'use strict';
const path = require('path');
const crypto = require('crypto');

function intFromEnv(name, fallback) {
  const value = parseInt(process.env[name], 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const config = {
  port: intFromEnv('PORT', 3000),
  host: process.env.HOST || '0.0.0.0',
  dataFile: process.env.DATA_FILE
    ? path.resolve(process.env.DATA_FILE)
    : path.join(__dirname, '..', 'data', 'db.json'),
  floors: intFromEnv('FLOORS', 3),
  slotsPerFloor: intFromEnv('SLOTS_PER_FLOOR', 50),
  hourlyRate: intFromEnv('HOURLY_RATE', 40), // ₹ per started hour
  graceMinutes: intFromEnv('GRACE_MINUTES', 15),
  dailyCap: intFromEnv('DAILY_CAP', 300),
  tokenSecret: process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex'),
  tokenSecretIsEphemeral: !process.env.TOKEN_SECRET,
  tokenTtlSeconds: 12 * 60 * 60,
};

module.exports = config;
