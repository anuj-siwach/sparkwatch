# SparkWatch

Electricity and water monitoring for a campus, society or group of buildings (Dev or Die, problem statement 05).
Record or import meter readings, see usage over time, flag waste (night-time use, spikes, leaks, daily limits),
estimate bills, and track saving targets and eco challenges.

**Stack:** React 18 + Vite, Node 20+/Express 5, MongoDB (Mongoose), JWT auth, Recharts.

## Quick start (local)

Requirements: Node 20+, MongoDB 6+ **as a replica set** (Atlas free tier works; a single-node local replica set also works).

```bash
npm run install:all
cp server/.env.example server/.env      # then edit; see "Environment variables"
npm run seed                            # optional: demo community with SIMULATED data
npm run dev:server                      # API on :4000
npm run dev:client                      # UI on :5173 (proxies /api to :4000)
```

Single-node local replica set (once): start `mongod --replSet rs0 --dbpath <dir>`, then in `mongosh`: `rs.initiate()`.
On a standalone MongoDB the app still runs in development (`ALLOW_NO_TRANSACTIONS=true`), but community registration is then not atomic.

**Production-style run** (API serves the built UI on one origin):

```bash
npm run build
NODE_ENV=production JWT_SECRET=<48+ random chars> MONGODB_URI=<uri> npm start
```
Serve it over **HTTPS** (reverse proxy). In production the refresh cookie is `Secure` and HSTS is sent, and `trust proxy` is set to 1.

## Demo accounts (after `npm run seed`, local development only)

| Role | Email | Password |
|---|---|---|
| Admin | admin@sparkwatch.demo | `SEED_PASSWORD` or `Demo@12345` |
| Manager | manager@sparkwatch.demo | same |
| Resident (unit A101) | resident@sparkwatch.demo | same |

Community join code: `GREENDEMO`. The seed adds data only (never deletes), is idempotent, and refuses to run in production.
All seeded readings are **simulated** and labelled so.

## Roles

| | Resident | Manager | Admin |
|---|---|---|---|
| View usage, alerts, targets, challenges, reports | own unit only | all, or only assigned buildings | all |
| Add manual readings | own unit's meters | in scope | all |
| CSV import, simulator, delete readings, run checks, acknowledge/resolve alerts | no | yes | yes |
| Create targets / challenges | no | yes (challenges: unrestricted managers) | yes |
| Buildings, floors, units, meters, device keys, limits, tariffs, settings, users | no | read structure | yes |

Roles are checked on every API request against the database (a token carries no authority), and the UI hides what you cannot do.
Data is isolated per community, and per building/unit within it.

## Environment variables (`server/.env`)

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | development | `production` enforces secrets, Secure cookies, no seeding |
| `PORT` | 4000 | |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/sparkwatch?directConnection=true` | tests use `sparkwatch_test` |
| `JWT_SECRET` | random per start (dev only) | **required in production**, 32+ chars |
| `ACCESS_TOKEN_TTL` / `REFRESH_TOKEN_DAYS` | 15m / 7 | access token in memory; refresh token in an httpOnly cookie, rotated on use |
| `CLIENT_ORIGIN` | http://localhost:5173 | CORS origin for the dev UI |
| `ALLOW_NO_TRANSACTIONS` | true in dev, false in prod | fall back when MongoDB is not a replica set |
| `SCHEDULER_MINUTES` | 15 | reminder checks |
| `SEED_PASSWORD` | `Demo@12345` | demo users only |

## How data works

- **Readings are consumption per interval** (kWh or litres used in the interval starting at `timestamp`), not a running meter total.
- Stored as UTC; the community time zone drives day/week/month bucketing. Timestamps without an offset are read in that zone. Truncated to the minute.
- One reading per meter per minute (unique index). Re-importing or re-sending is safe: existing readings are **never overwritten**.
- Every reading records `source` = `manual | csv | iot | simulated`, its unit, meter and import batch. Charts, reports and the dashboard have a **Data** filter (all / real / simulated) and show a notice whenever simulated readings are included.
- Missing periods are left out of charts, not interpolated. Aggregate "main" meters can be excluded from totals (`countInTotals`) to avoid double counting sub-meters.
- Costs: slab tariff applied per meter per calendar month (partial months are billed as they stand). CO₂ = kWh × emission factor.

### Ingestion
1. **Manual**: Readings page. 2. **CSV**: `meter,timestamp,value` (meter = serial); template download, per-row errors, batch history. Max 5 MB / 50,000 rows.
3. **IoT**: `POST /api/ingest/iot` with header `X-Meter-Key: <meterId>.<secret>` and `{"readings":[{"timestamp","value"}]}` (≤500). Keys are per meter, stored hashed, shown once, rotatable.
4. **Simulator**: Readings → Simulator (or `POST /api/simulator/run`). Deterministic by seed, optional injected anomalies, always `source: simulated`.

### Detection (runs whenever readings arrive, last 30 days, plus "Run checks now")
Daily limit exceeded (meter > building > community limit); hourly spike versus the same hour over the previous 14 days (robust median/MAD);
night-time electricity use relative to daytime and the meter's own history; possible water leak (flow in every night hour, escalates after 3 days).
Sensitivity is configurable in Settings → Community. Alerts are deduplicated and never reset once handled.
Reminders: overdue readings (meters with an expected frequency), targets at risk/ending, finished challenges. Everything lands in the notification centre.

## API overview
All under `/api`, JSON, `Authorization: Bearer <access token>` except `auth/*` and `ingest/iot`.
`auth` (register, register-community, login, refresh, logout, me, change-password) · `structure` (tree, meters, buildings, floors, units) ·
`readings` (create, list, import, imports, template.csv, delete) · `simulator/run` · `analytics` (usage, compare, breakdown, overview) ·
`alerts` (list, patch, run-checks, thresholds) · `notifications` · `targets` · `challenges` · `reports/summary` (json/csv) · `settings` · `users`.
Errors are `{ "error": "<friendly message>", "code": "..." }`.

## Database notes
Collections: `users`, `communities` (settings + tariffs), `buildings`, `floors`, `units`, `meters`, `readings`, `importbatches`, `thresholds`, `alerts`, `notifications` (TTL 180 days), `targets`, `challenges`.
Key indexes: `readings {meter, ts}` unique, `{community, building, ts}`, `alerts {community, dedupeKey}` unique, `users.email` unique.
Indexes are created by Mongoose `autoIndex` on first start. No migrations exist yet; schema changes are additive.
Registration of a community (community + first admin) runs in a transaction.

**Backups:** use `mongodump --uri "$MONGODB_URI" --gzip --archive=backup.gz` before upgrades; restore with `mongorestore --gzip --archive=backup.gz`. Tests only ever touch the database named `*_test` and refuse to run otherwise.

## Tests and checks
```bash
npm test        # server: 39 integration tests against a real MongoDB (needs a replica set at 127.0.0.1:27017); client: unit tests
npm run lint
npm run build
```
Server tests cover auth, lockout, refresh rotation, RBAC for all three roles, community/building isolation, all four ingestion methods, validation, analytics for all periods, tariffs, savings, anomaly/leak detection, alerts, notifications, reminders, targets, challenges and reports.

## Known limitations
- No password-reset or email verification (no email service); notifications are in-app only (no email/SMS/push).
- IoT ingestion is HTTP only; there is no MQTT broker bridge.
- CSV import and the simulator are idempotent but not wrapped in one transaction (large writes); a failed import can leave a partial, clearly marked batch.
- Targets and challenges always use all readings (real + simulated) and do not label simulated data the way charts and reports do.
- The scheduler runs inside the API process (safe with several instances thanks to deduplication keys, but not a job queue).
- The UI lets you scope a manager to one building; the API supports several.
- Water is in litres; tariff slabs are monthly, per meter. No forecasting or what-if bill scenarios.
- Accessibility was checked automatically (axe-core: no violations in light and dark) and by keyboard-oriented markup, but not with a screen reader.
