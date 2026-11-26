/**
 * Adds a demo community (additive only: never deletes or overwrites data).
 * Demo readings are SIMULATED and labelled source="simulated". Not for production.
 */
import bcrypt from 'bcrypt';
import config from '../config.js';
import { connect, disconnect } from '../db.js';
import { Community } from '../models/community.js';
import { User } from '../models/user.js';
import { Building, Floor, Unit, Meter, generateIngestKey } from '../models/structure.js';
import { Threshold, Target } from '../models/ops.js';
import { simulate } from '../services/simulator.js';
import mongoose from 'mongoose';

if (config.isProd && process.env.ALLOW_SEED_IN_PRODUCTION !== 'true') { console.error('Refusing to seed in production.'); process.exit(1); }
const password = process.env.SEED_PASSWORD || 'Demo@12345';
const NAME = 'Greenfield Campus (demo)';

console.log('[1/5] Connecting to MongoDB...');
await connect();
console.log('[1/5] MongoDB connected.');
if (await Community.exists({ name: NAME })) { console.log('Demo community already exists. Nothing changed.'); await disconnect(); process.exit(0); }
console.log('[2/5] Creating demo community and structure...');
const community = await Community.create({ name: NAME, joinCode: 'GREEN-DEMO'.replace('-', '').slice(0, 10), timezone: 'Asia/Kolkata' });
const cid = community._id, hash = await bcrypt.hash(password, config.bcryptRounds);
const meters = [];
const wings = [['Wing A', 3, 4], ['Wing B', 3, 4]];
const buildings = [];
for (const [bn, floors, units] of wings) {
  const b = await Building.create({ community: cid, name: bn }); buildings.push(b);
  for (let lvl = 1; lvl <= floors; lvl++) {
    const f = await Floor.create({ community: cid, building: b._id, level: lvl });
    for (let n = 1; n <= units; n++) {
      const u = await Unit.create({ community: cid, building: b._id, floor: f._id, name: `${bn[5]}${lvl}0${n}` });
      for (const type of ['electricity', 'water']) {
        const _id = new mongoose.Types.ObjectId(), k = generateIngestKey(_id);
        meters.push(await Meter.create({ _id, community: cid, building: b._id, floor: f._id, unit: u._id, name: `${u.name} ${type === 'electricity' ? 'power' : 'water'}`, serial: `${type[0].toUpperCase()}-${u.name}`, type, ingestKeyHash: k.hash, ingestKeyPrefix: k.prefix }));
      }
    }
  }
}
const unit1 = await Unit.findOne({ community: cid, name: 'A101' });
const mk = (name, email, role, extra = {}) => User.create({ community: cid, name, email, passwordHash: hash, role, ...extra });
await mk('Demo Admin', 'admin@sparkwatch.demo', 'admin');
await mk('Demo Manager', 'manager@sparkwatch.demo', 'manager');
await mk('Demo Resident', 'resident@sparkwatch.demo', 'resident', { unit: unit1._id });
await Threshold.create({ community: cid, utility: 'electricity', scope: 'community', dailyLimit: 25 });
await Threshold.create({ community: cid, utility: 'water', scope: 'community', dailyLimit: 600 });

const to = new Date(), from = new Date(to.getTime() - 50 * 864e5);
const parts = [];
for (const type of ['electricity', 'water']) parts.push(await simulate({ community, meters: meters.filter((m) => m.type === type), from, to, intervalMinutes: 60, anomalies: true, seed: 42 }));console.log('[3/5] Generating simulated readings...');
for (const type of ['electricity', 'water']) {
  console.log(`[3/5] Processing ${type} meters...`);
  parts.push(await simulate({ community, meters: meters.filter((m) => m.type === type), from, to, intervalMinutes: 60, anomalies: true, seed: 42 }));
}
console.log('[4/5] Readings and alerts processed.');await Target.create({ community: cid, name: 'Cut electricity 10% this month', utility: 'electricity', startDate: new Date(to.getTime() - 15 * 864e5), endDate: new Date(to.getTime() + 15 * 864e5), baseline: 2800, reductionPercent: 10 });

console.log(`Seeded "${NAME}": ${buildings.length} buildings, ${meters.length} meters, ${out.batch.counts.inserted} SIMULATED readings, ${out.alertsCreated} alerts.`);
console.log(`Join code: ${community.joinCode}`);
console.log(`Demo logins (password from SEED_PASSWORD or the dev default): admin@sparkwatch.demo, manager@sparkwatch.demo, resident@sparkwatch.demo`);
console.log('[5/5] Disconnecting from MongoDB...');
await disconnect();
