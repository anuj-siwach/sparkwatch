import request from 'supertest';
import mongoose from 'mongoose';
import { connect, disconnect } from '../src/db.js';
import { createApp } from '../src/app.js';
import config from '../src/config.js';

export async function boot() {
  if (!/_test(\?|$)/.test(config.mongoUri)) throw new Error('Refusing to run tests against a non-test database');
  await connect();
  await mongoose.connection.dropDatabase(); // test database only (guarded above)
  const app = await createApp();
  await mongoose.syncIndexes();
  return app;
}
export const stop = () => disconnect();
export const bearer = (t) => ({ Authorization: `Bearer ${t}` });
export const PW = 'Passw0rd1';

export async function registerCommunity(app, tag = 'a') {
  const res = await request(app).post('/api/auth/register-community').send({ communityName: `Campus ${tag}`, name: `Admin ${tag}`, email: `admin-${tag}@test.dev`, password: PW, timezone: 'Asia/Kolkata' });
  if (res.status !== 201) throw new Error(`register-community failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.accessToken, user: res.body.user, cookie: res.headers['set-cookie'] };
}

/** Community with admin, manager, resident (assigned to unit1), one building/floor/two units and a meter of each type. */
export async function fixture(app, tag = 'a') {
  const admin = await registerCommunity(app, tag);
  const A = (m, url, body) => request(app)[m](url).set(bearer(admin.token)).send(body);
  const settings = (await A('get', '/api/settings')).body;
  const building = (await A('post', '/api/structure/buildings', { name: 'Wing A' })).body;
  const floor = (await A('post', '/api/structure/floors', { building: building._id, level: 1 })).body;
  const unit1 = (await A('post', '/api/structure/units', { floor: floor._id, name: '101' })).body;
  const unit2 = (await A('post', '/api/structure/units', { floor: floor._id, name: '102' })).body;
  const mk = async (body) => (await A('post', '/api/structure/meters', body)).body;
  const elec = await mk({ name: 'Room 101 power', type: 'electricity', unit: unit1._id, serial: `E101-${tag}`, building: building._id });
  const water = await mk({ name: 'Room 101 water', type: 'water', unit: unit1._id, serial: `W101-${tag}`, building: building._id });
  const elec2 = await mk({ name: 'Room 102 power', type: 'electricity', unit: unit2._id, serial: `E102-${tag}`, building: building._id });
  const join = async (name, email) => {
    const r = await request(app).post('/api/auth/register').send({ name, email, password: PW, joinCode: settings.joinCode });
    return { token: r.body.accessToken, id: r.body.user.id };
  };
  const manager = await join('Mia Manager', `mgr-${tag}@test.dev`);
  const resident = await join('Rhea Resident', `res-${tag}@test.dev`);
  await A('patch', `/api/users/${manager.id}`, { role: 'manager' });
  await A('patch', `/api/users/${resident.id}`, { unit: unit1._id });
  return { admin, manager, resident, settings, building, floor, unit1, unit2, elec: elec.meter, elecKey: elec.ingestKey, water: water.meter, elec2: elec2.meter, A };
}
export { request };
