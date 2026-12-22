'use strict';
const crypto = require('crypto');

/**
 * FlowPark domain logic.
 *
 * Preserves the original behaviour (3 floors × 50 slots, fill Floor 1 first,
 * simulated QR entry / per-floor exit, realtime `parkingUpdate` state) while
 * fixing its core flaw: the original derived slot numbers from the available
 * count, so after an exit a new car could be issued a slot that was already
 * taken. Here every slot is a real entity and every entry creates a ticket
 * bound to a unique free slot.
 */

const VEHICLE_TYPES = ['car', 'motorcycle', 'ev', 'accessible'];

class ParkingError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function slotTypeFor(number) {
  if (number <= 2) return 'accessible';
  if (number <= 6) return 'ev';
  return 'standard';
}

function buildSlots(floors, slotsPerFloor) {
  const slots = [];
  for (let floor = 1; floor <= floors; floor++) {
    for (let n = 1; n <= slotsPerFloor; n++) {
      slots.push({
        id: `F${floor}-${String(n).padStart(2, '0')}`,
        floor,
        number: n,
        type: slotTypeFor(n),
      });
    }
  }
  return slots;
}

function normalizePlate(plate) {
  return String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function calculateFee(entryAt, exitAt, { hourlyRate, graceMinutes, dailyCap }) {
  const minutes = Math.max(0, (exitAt - entryAt) / 60000);
  if (minutes <= graceMinutes) return 0;
  const hours = Math.ceil(minutes / 60);
  const days = Math.ceil(hours / 24);
  return Math.min(hours * hourlyRate, days * dailyCap);
}

class ParkingService {
  constructor(store, config) {
    this.store = store;
    this.config = config;
    this.slots = buildSlots(config.floors, config.slotsPerFloor);
  }

  get db() { return this.store.data; }

  activeTickets() {
    return this.db.tickets.filter((t) => t.status === 'active');
  }

  occupiedSlotIds() {
    return new Set(this.activeTickets().map((t) => t.slotId));
  }

  /** Original state shape (kept for compatibility) plus richer detail. */
  getState() {
    const occupied = this.occupiedSlotIds();
    const floors = {};
    for (let floor = 1; floor <= this.config.floors; floor++) {
      const floorSlots = this.slots.filter((s) => s.floor === floor);
      const available = floorSlots.filter((s) => !occupied.has(s.id)).length;
      floors[floor] = { total: floorSlots.length, available, occupied: floorSlots.length - available };
    }
    const totalCapacity = this.slots.length;
    const availableSpaces = totalCapacity - occupied.size;
    return {
      totalCapacity,
      availableSpaces,
      occupiedSpaces: occupied.size,
      occupancyPercent: totalCapacity ? Math.round((occupied.size / totalCapacity) * 100) : 0,
      floors,
      slots: this.slots.map((slot) => {
        const ticket = this.activeTickets().find((t) => t.slotId === slot.id);
        return {
          ...slot,
          status: ticket ? 'occupied' : 'available',
          ticketId: ticket ? ticket.id : null,
          plate: ticket ? ticket.plate : null,
          entryAt: ticket ? ticket.entryAt : null,
        };
      }),
      activeTickets: this.activeTickets().slice().sort((a, b) => b.entryAt - a.entryAt),
      activity: this.db.activity.slice(0, 30),
      stats: this.getStats(),
      pricing: {
        hourlyRate: this.config.hourlyRate,
        graceMinutes: this.config.graceMinutes,
        dailyCap: this.config.dailyCap,
      },
      updatedAt: Date.now(),
    };
  }

  getStats(now = Date.now()) {
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    const completed = this.db.tickets.filter((t) => t.status === 'completed');
    const completedToday = completed.filter((t) => t.exitAt >= startOfDay.getTime());
    const enteredToday = this.db.tickets.filter((t) => t.entryAt >= startOfDay.getTime());
    const durations = completed.map((t) => (t.exitAt - t.entryAt) / 60000);
    return {
      entriesToday: enteredToday.length,
      exitsToday: completedToday.length,
      revenueToday: completedToday.reduce((sum, t) => sum + (t.fee || 0), 0),
      revenueTotal: completed.reduce((sum, t) => sum + (t.fee || 0), 0),
      averageStayMinutes: durations.length
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : 0,
    };
  }

  #log(type, message, meta = {}) {
    this.db.activity.unshift({ id: crypto.randomUUID(), type, message, at: Date.now(), ...meta });
    this.db.activity = this.db.activity.slice(0, 200);
  }

  #findSlot(vehicleType) {
    const occupied = this.occupiedSlotIds();
    const preference = {
      accessible: ['accessible', 'standard', 'ev'],
      ev: ['ev', 'standard', 'accessible'],
      motorcycle: ['standard', 'ev', 'accessible'],
      car: ['standard', 'ev', 'accessible'],
    }[vehicleType] || ['standard', 'ev', 'accessible'];
    // Original allocation order: lowest floor first.
    for (const type of preference) {
      const slot = this.slots.find((s) => s.type === type && !occupied.has(s.id));
      if (slot) return slot;
    }
    return null;
  }

  enter({ plate, vehicleType = 'car', source = 'manual' } = {}) {
    if (!VEHICLE_TYPES.includes(vehicleType)) {
      throw new ParkingError(`vehicleType must be one of: ${VEHICLE_TYPES.join(', ')}`);
    }
    const normalizedPlate = normalizePlate(plate);
    if (plate && (normalizedPlate.length < 4 || normalizedPlate.length > 15)) {
      throw new ParkingError('Enter a valid vehicle number plate');
    }
    if (normalizedPlate && this.activeTickets().some((t) => t.plate === normalizedPlate)) {
      throw new ParkingError(`Vehicle ${normalizedPlate} is already parked`, 409);
    }
    const slot = this.#findSlot(vehicleType);
    if (!slot) throw new ParkingError('Parking full — all floors are occupied', 409);

    this.db.counters.ticket += 1;
    const ticket = {
      id: `FP-${String(this.db.counters.ticket).padStart(5, '0')}`,
      plate: normalizedPlate || `SIM-${this.db.counters.ticket}`,
      vehicleType,
      floor: slot.floor,
      slotId: slot.id,
      slot: slot.id, // original field name, kept for compatibility
      entryAt: Date.now(),
      exitAt: null,
      fee: null,
      status: 'active',
      source,
    };
    this.db.tickets.push(ticket);
    this.#log('entry', `${ticket.plate} entered → Floor ${slot.floor}, ${slot.id}`, { ticketId: ticket.id });
    this.store.save();
    return { success: true, ...ticket };
  }

  exit({ ticketId, plate } = {}) {
    const normalizedPlate = normalizePlate(plate);
    const ticket = this.activeTickets().find(
      (t) => (ticketId && t.id === String(ticketId).toUpperCase()) || (normalizedPlate && t.plate === normalizedPlate),
    );
    if (!ticket) throw new ParkingError('No active ticket found for that ID / plate', 404);
    return this.#completeExit(ticket);
  }

  /** Original simulation behaviour: release a car from a given floor. */
  simulateExit(floor) {
    const floorNum = Number(floor);
    if (!Number.isInteger(floorNum) || floorNum < 1 || floorNum > this.config.floors) {
      throw new ParkingError(`floor must be between 1 and ${this.config.floors}`);
    }
    const ticket = this.activeTickets()
      .filter((t) => t.floor === floorNum)
      .sort((a, b) => a.entryAt - b.entryAt)[0];
    if (!ticket) throw new ParkingError(`No parked vehicles on Floor ${floorNum}`, 409);
    return this.#completeExit(ticket);
  }

  #completeExit(ticket) {
    ticket.exitAt = Date.now();
    ticket.status = 'completed';
    ticket.fee = calculateFee(ticket.entryAt, ticket.exitAt, this.config);
    ticket.durationMinutes = Math.max(0, Math.round((ticket.exitAt - ticket.entryAt) / 60000));
    this.#log('exit', `${ticket.plate} exited ${ticket.slotId} · ₹${ticket.fee}`, { ticketId: ticket.id });
    this.store.save();
    return { success: true, ...ticket };
  }
}

module.exports = { ParkingService, ParkingError, calculateFee, normalizePlate, VEHICLE_TYPES };
