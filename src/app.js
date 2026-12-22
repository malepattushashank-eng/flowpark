'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { ParkingError } = require('./parking');
const { hashPassword, verifyPassword, signToken, verifyToken, publicUser } = require('./auth');

function createApp({ parking, store, config }) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
    });
    next();
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const broadcast = () => io.emit('parkingUpdate', parking.getState());
  const fail = (res, err) => {
    const status = err instanceof ParkingError ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, error: status === 500 ? 'Internal server error' : err.message });
  };

  // ── Auth ────────────────────────────────────────────────────────────────
  const authAttempts = new Map(); // ip -> {count, resetAt}
  function rateLimitAuth(req, res, next) {
    const now = Date.now();
    const entry = authAttempts.get(req.ip) || { count: 0, resetAt: now + 15 * 60 * 1000 };
    if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + 15 * 60 * 1000; }
    entry.count += 1;
    authAttempts.set(req.ip, entry);
    if (entry.count > 30) return res.status(429).json({ success: false, error: 'Too many attempts, try again later' });
    next();
  }

  function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    const user = verifyToken(header.replace(/^Bearer\s+/i, ''), config.tokenSecret);
    if (!user) return res.status(401).json({ success: false, error: 'Sign in to perform this action' });
    req.user = user;
    next();
  }

  function issueToken(res, user) {
    res.json({
      success: true,
      token: signToken(user, config.tokenSecret, config.tokenTtlSeconds),
      user: publicUser(user),
    });
  }

  app.post('/api/auth/register', rateLimitAuth, (req, res) => {
    const { name, email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Enter your name and a valid email' });
    }
    if (!password || String(password).length < 8) {
      return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
    }
    if (store.data.users.some((u) => u.email === cleanEmail)) {
      return res.status(409).json({ success: false, error: 'An account with this email already exists' });
    }
    const user = {
      id: crypto.randomUUID(),
      name: String(name).trim().slice(0, 80),
      email: cleanEmail,
      passwordHash: hashPassword(String(password)),
      role: store.data.users.length === 0 ? 'admin' : 'operator',
      createdAt: Date.now(),
    };
    store.data.users.push(user);
    store.save();
    issueToken(res, user);
  });

  app.post('/api/auth/login', rateLimitAuth, (req, res) => {
    const { email, password } = req.body || {};
    const user = store.data.users.find((u) => u.email === String(email || '').trim().toLowerCase());
    if (!user || !verifyPassword(String(password || ''), user.passwordHash)) {
      return res.status(401).json({ success: false, error: 'Invalid email or password' });
    }
    issueToken(res, user);
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ success: true, user: { id: req.user.sub, name: req.user.name, email: req.user.email, role: req.user.role } });
  });

  // ── Parking API ─────────────────────────────────────────────────────────
  app.get('/api/health', (req, res) => res.json({ success: true, status: 'ok', service: 'FlowPark', version: '2.0.0' }));
  app.get('/api/state', (req, res) => res.json({ success: true, state: parking.getState() }));
  app.get('/api/stats', (req, res) => res.json({ success: true, stats: parking.getStats() }));
  app.get('/api/tickets', (req, res) => {
    const status = req.query.status;
    const tickets = store.data.tickets
      .filter((t) => !status || t.status === status)
      .slice().sort((a, b) => b.entryAt - a.entryAt).slice(0, 200);
    res.json({ success: true, tickets });
  });

  app.post('/api/entry', requireAuth, (req, res) => {
    try {
      const ticket = parking.enter({ plate: req.body?.plate, vehicleType: req.body?.vehicleType, source: 'manual' });
      broadcast();
      res.status(201).json({ success: true, ticket, state: parking.getState() });
    } catch (err) { fail(res, err); }
  });

  app.post('/api/exit', requireAuth, (req, res) => {
    try {
      const ticket = parking.exit({ ticketId: req.body?.ticketId, plate: req.body?.plate });
      broadcast();
      res.json({ success: true, ticket, state: parking.getState() });
    } catch (err) { fail(res, err); }
  });

  // Hardware simulation (original feature, now authenticated + ticketed)
  app.post('/api/simulate/entry', requireAuth, (req, res) => {
    try {
      const ticket = parking.enter({ vehicleType: req.body?.vehicleType || 'car', source: 'simulation' });
      broadcast();
      res.status(201).json({ success: true, ticket, state: parking.getState() });
    } catch (err) { fail(res, err); }
  });

  app.post('/api/simulate/exit', requireAuth, (req, res) => {
    try {
      const ticket = parking.simulateExit(req.body?.floor);
      broadcast();
      res.json({ success: true, ticket, state: parking.getState() });
    } catch (err) { fail(res, err); }
  });

  app.use('/api', (req, res) => res.status(404).json({ success: false, error: 'API route not found' }));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: 'Invalid JSON body' });
    fail(res, err);
  });

  // ── Realtime (original event names preserved) ───────────────────────────
  io.on('connection', (socket) => {
    socket.emit('parkingUpdate', parking.getState());
    const authed = () => verifyToken(socket.handshake.auth?.token, config.tokenSecret);

    socket.on('simulateEntry', () => {
      if (!authed()) return socket.emit('allocationResult', { success: false, message: 'Sign in to simulate entry' });
      try {
        const allocation = parking.enter({ source: 'simulation' });
        broadcast();
        socket.emit('allocationResult', allocation);
      } catch (err) {
        socket.emit('allocationResult', { success: false, message: err.message });
      }
    });

    socket.on('simulateExit', (floorNum) => {
      if (!authed()) return socket.emit('allocationResult', { success: false, message: 'Sign in to simulate exit' });
      try {
        const result = parking.simulateExit(floorNum);
        broadcast();
        socket.emit('allocationResult', { ...result, exited: true });
      } catch (err) {
        socket.emit('allocationResult', { success: false, message: err.message });
      }
    });
  });

  return { app, server, io, broadcast };
}

module.exports = { createApp };
