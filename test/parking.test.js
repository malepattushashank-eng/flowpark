'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../src/store');
const { ParkingService, calculateFee } = require('../src/parking');

function makeService(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowpark-test-'));
  const config = {
    floors: 3, slotsPerFloor: 50, hourlyRate: 40, graceMinutes: 15, dailyCap: 300,
    ...overrides,
  };
  const store = new JsonStore(path.join(dir, 'db.json'));
  return { parking: new ParkingService(store, config), store, config };
}

test('allocates lowest floor first, like the original', () => {
  const { parking } = makeService();
  const ticket = parking.enter({ plate: 'TS09AB1234' });
  assert.equal(ticket.floor, 1);
  assert.equal(ticket.slotId, 'F1-07'); // standard slots start after accessible/EV bays
  assert.equal(parking.getState().availableSpaces, 149);
});

test('never reissues an occupied slot after an exit (original bug)', () => {
  const { parking } = makeService();
  const a = parking.enter({ plate: 'AAAA1111' });
  const b = parking.enter({ plate: 'BBBB2222' });
  parking.exit({ ticketId: a.id });
  const c = parking.enter({ plate: 'CCCC3333' });
  assert.notEqual(c.slotId, b.slotId);
  const activeSlots = parking.activeTickets().map((t) => t.slotId);
  assert.equal(new Set(activeSlots).size, activeSlots.length);
});

test('rejects duplicate plates and invalid input', () => {
  const { parking } = makeService();
  parking.enter({ plate: 'TS09AB1234' });
  assert.throws(() => parking.enter({ plate: 'ts-09-ab-1234' }), /already parked/);
  assert.throws(() => parking.enter({ plate: 'X' }), /valid vehicle number/);
  assert.throws(() => parking.enter({ vehicleType: 'truck' }), /vehicleType/);
});

test('EV and accessible vehicles get matching bays first', () => {
  const { parking } = makeService();
  assert.equal(parking.enter({ plate: 'EVEV1111', vehicleType: 'ev' }).slotId, 'F1-03');
  assert.equal(parking.enter({ plate: 'ACCE1111', vehicleType: 'accessible' }).slotId, 'F1-01');
});

test('simulateExit releases the oldest vehicle on that floor', () => {
  const { parking } = makeService();
  const first = parking.enter({ source: 'simulation' });
  parking.enter({ source: 'simulation' });
  const exited = parking.simulateExit(1);
  assert.equal(exited.id, first.id);
  assert.throws(() => parking.simulateExit(3), /No parked vehicles/);
  assert.throws(() => parking.simulateExit(9), /between 1 and 3/);
});

test('fee calculation honours grace period and daily cap', () => {
  const pricing = { hourlyRate: 40, graceMinutes: 15, dailyCap: 300 };
  const start = 1_000_000_000_000;
  assert.equal(calculateFee(start, start + 10 * 60000, pricing), 0);
  assert.equal(calculateFee(start, start + 61 * 60000, pricing), 80);
  assert.equal(calculateFee(start, start + 30 * 60 * 60000, pricing), 600);
});

test('state persists across restarts', () => {
  const { parking, store, config } = makeService();
  parking.enter({ plate: 'TS09AB1234' });
  const reopened = new ParkingService(new JsonStore(store.file), config);
  assert.equal(reopened.getState().occupiedSpaces, 1);
  assert.equal(reopened.activeTickets()[0].plate, 'TS09AB1234');
});

test('full car park rejects further entries', () => {
  const { parking } = makeService({ floors: 1, slotsPerFloor: 2 });
  parking.enter({}); parking.enter({});
  assert.throws(() => parking.enter({}), /Parking full/);
});
