'use strict';
const config = require('./src/config');
const { JsonStore } = require('./src/store');
const { ParkingService } = require('./src/parking');
const { createApp } = require('./src/app');

const store = new JsonStore(config.dataFile);
const parking = new ParkingService(store, config);
const { server } = createApp({ parking, store, config });

if (config.tokenSecretIsEphemeral) {
  console.warn('WARNING: TOKEN_SECRET not set — using a temporary secret; logins reset on restart. Set it in your environment (see .env.example).');
}

server.listen(config.port, config.host, () => {
  console.log(`FlowPark running on http://localhost:${config.port}`);
  console.log(`Capacity: ${config.floors} floors × ${config.slotsPerFloor} slots · Data: ${config.dataFile}`);
});
