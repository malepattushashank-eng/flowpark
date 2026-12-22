# FlowPark — Smart Parking Management

Real-time multi-floor parking management: live occupancy dashboard, unique
slot allocation, ticketing with fee calculation, operator authentication, and
the original hardware (QR entry / per-floor exit) simulation — upgraded from
a prototype fragment into a complete, runnable product.

![Stack](https://img.shields.io/badge/Node.js-Express-339933) ![Realtime](https://img.shields.io/badge/Realtime-Socket.IO-black) ![Tests](https://img.shields.io/badge/tests-8%20passing-brightgreen)

## What was wrong with the original

The uploaded project was an incomplete fragment, not a runnable app:

| # | Issue | Fix in v2 |
| --- | --- | --- |
| 1 | `index.html` contained only the simulation panel — no `<html>`, no dashboard elements, no script/style includes. `app.js` referenced elements (`#total-capacity`, `#floor-1`, …) that didn't exist, so it crashed on load | Complete dashboard page with all elements, Socket.IO client and styles wired up |
| 2 | `style.css` was empty (0 bytes) | Full premium design system: dark/light themes, responsive layout, animations, skeleton loading |
| 3 | No `package.json` — dependencies (`express`, `socket.io`) were undeclared | `package.json` + scripts (`start`, `dev`, `test`) |
| 4 | Slot numbers were derived from the available count (`50 - available`), so after an exit a new car could be issued a slot already taken | Every slot is a real entity (`F1-01`…`F3-50`); allocation picks a genuinely free slot and binds it to a ticket |
| 5 | State lived only in memory — restart wiped the car park | Atomic JSON persistence (`data/db.json`), survives restarts, corrupt-file backup |
| 6 | Exits were anonymous per-floor decrements; no vehicles, tickets, duration or fees | Tickets with plate, vehicle type, entry/exit times, duration and fee (grace period + daily cap) |
| 7 | Anyone could emit entry/exit events; no auth or validation | Operator/admin accounts, scrypt password hashing, HMAC tokens, input validation, auth rate limiting |
| 8 | Odd folder name `detector.py/` containing JS, no Python detector | Clean structure: `src/` (config, store, parking domain, auth, app), `public/`, `test/` |

Original behaviour preserved: 3 floors × 50 slots, allocation fills Floor 1
first, `parkingUpdate` / `allocationResult` socket events, `simulateEntry` /
`simulateExit` simulation, and the green/amber/red floor status colours.

## Features

- **Live dashboard** — capacity, availability, occupancy %, revenue today;
  per-floor bars with Available / Almost full / Full status; updates pushed
  to every open tab via Socket.IO
- **Slot explorer** — all 150 slots with search (slot / plate / ticket) and
  filters by floor, status and type (standard, EV charging, accessible)
- **Gate operations** — issue tickets by plate + vehicle type (EV/accessible
  vehicles get matching bays first), close tickets by ID or plate with
  automatic fee calculation
- **Hardware Simulation Center** — the original QR-entry and per-floor exit
  simulation, now creating real tickets
- **Auth & roles** — first registered account is `admin`, later accounts are
  `operator`; viewing is public, operations require sign-in
- **Activity feed & active tickets table** with live durations
- **Dark / light mode**, fully responsive, toast notifications, skeleton
  loading states

## Run it

```bash
npm install
npm start
# Open http://localhost:3000
```

Then click **Sign in → Create account** (first account becomes admin) and use
Gate operations or the Simulation Center.

Configuration via environment variables (see `.env.example`):

```bash
TOKEN_SECRET=a-long-random-string PORT=3000 npm start
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `TOKEN_SECRET` | *(temporary random)* | Signing secret for auth tokens — set this in production |
| `FLOORS` / `SLOTS_PER_FLOOR` | `3` / `50` | Car park size |
| `HOURLY_RATE` / `GRACE_MINUTES` / `DAILY_CAP` | `40` / `15` / `300` | Pricing in ₹ |
| `DATA_FILE` | `./data/db.json` | Database file location |

## Test it

```bash
npm test
```

8 unit tests cover allocation order, the original duplicate-slot bug,
duplicate-plate rejection, EV/accessible bay preference, simulated exits,
fee calculation (grace + daily cap), persistence across restarts, and the
full-car-park case.

Manual check: start the server, create an account, simulate a few entries,
exit a car from Floor 1, then simulate another entry — the new ticket must
never reuse a slot that is still occupied. Restart the server: parked cars
and tickets are still there.

## API

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | – | Service health |
| GET | `/api/state` | – | Full live state (floors, slots, tickets, stats) |
| GET | `/api/stats` | – | Entries/exits/revenue today, average stay |
| GET | `/api/tickets?status=active` | – | Ticket history |
| POST | `/api/auth/register` | – | Create account (first = admin) |
| POST | `/api/auth/login` | – | Sign in, returns token |
| GET | `/api/auth/me` | ✓ | Current user |
| POST | `/api/entry` | ✓ | `{ plate, vehicleType }` → ticket + allocated slot |
| POST | `/api/exit` | ✓ | `{ ticketId }` or `{ plate }` → fee + duration |
| POST | `/api/simulate/entry` | ✓ | Simulated QR entry |
| POST | `/api/simulate/exit` | ✓ | `{ floor }` → exit oldest car on that floor |

Socket.IO events: `parkingUpdate` (state broadcast), `allocationResult`,
`simulateEntry`, `simulateExit` — same names as the original.

## Project structure

```text
flowpark/
├── server.js            # entry point
├── src/
│   ├── config.js        # environment configuration
│   ├── store.js         # atomic JSON persistence (swap for SQLite/Postgres later)
│   ├── parking.js       # domain logic: slots, tickets, pricing, stats
│   ├── auth.js          # scrypt hashing + HMAC tokens (no extra deps)
│   └── app.js           # Express API + Socket.IO wiring
├── public/
│   ├── index.html       # dashboard
│   ├── style.css        # design system (dark/light, responsive)
│   └── app.js           # realtime UI, filters, forms, toasts, auth
├── test/parking.test.js # node:test unit tests
└── data/db.json         # created on first run (git-ignored)
```

## Suggested next features

1. **Real detector integration** — the original folder was named
   `detector.py`; a YOLO/ANPR camera service can call `POST /api/entry` with
   the recognised plate, turning simulation into real automation.
2. **QR tickets** — render the ticket ID as a QR code at entry; scan to exit.
3. **Payments** — UPI/card checkout on exit, with receipts.
4. **Reservations** — pre-book a slot for a time window.
5. **Database upgrade** — move `src/store.js` to SQLite/Postgres when running
   multiple instances; the domain layer won't need changes.
6. **Analytics** — occupancy heatmaps by hour, revenue reports, peak alerts.
7. **Multi-site support** — several car parks under one operator account.
