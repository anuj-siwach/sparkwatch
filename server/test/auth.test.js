import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, stop, request, bearer, PW, fixture, registerCommunity } from './helpers.js';

let app, f;
before(async () => { app = await boot(); f = await fixture(app); });
after(stop);

test('passwords are bcrypt-hashed and never returned', async () => {
  const { User } = await import('../src/models/user.js');
  const u = await User.findOne({ email: 'admin-a@test.dev' }).select('+passwordHash');
  assert.match(u.passwordHash, /^\$2[aby]\$/);
  const me = await request(app).get('/api/auth/me').set(bearer(f.admin.token));
  assert.equal(JSON.stringify(me.body).includes('passwordHash'), false);
});

test('registration validates input and rejects weak passwords / duplicates', async () => {
  const bad = await request(app).post('/api/auth/register').send({ name: 'X', email: 'nope', password: 'short', joinCode: 'ZZZZ' });
  assert.equal(bad.status, 400);
  const weak = await request(app).post('/api/auth/register').send({ name: 'Weak One', email: 'weak@test.dev', password: 'onlyletters', joinCode: f.settings.joinCode });
  assert.equal(weak.status, 400);
  const dup = await request(app).post('/api/auth/register').send({ name: 'Dup One', email: 'res-a@test.dev', password: PW, joinCode: f.settings.joinCode });
  assert.equal(dup.status, 409);
  const wrongCode = await request(app).post('/api/auth/register').send({ name: 'Wrong Code', email: 'wc@test.dev', password: PW, joinCode: 'NOPE1234' });
  assert.equal(wrongCode.status, 404);
});

test('login, NoSQL-injection attempts, refresh rotation and logout', async () => {
  const inj = await request(app).post('/api/auth/login').send({ email: { $ne: '' }, password: { $ne: '' } });
  assert.equal(inj.status, 400);
  const ok = await request(app).post('/api/auth/login').send({ email: 'admin-a@test.dev', password: PW });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.accessToken);
  const cookie = ok.headers['set-cookie'];
  assert.match(cookie[0], /HttpOnly/);
  const r1 = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
  assert.equal(r1.status, 200);
  const replay = await request(app).post('/api/auth/refresh').set('Cookie', cookie); // rotated token must not work twice
  assert.equal(replay.status, 401);
  const out = await request(app).post('/api/auth/logout').set('Cookie', r1.headers['set-cookie']);
  assert.equal(out.status, 200);
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', r1.headers['set-cookie'])).status, 401);
});

test('failed logins are generic and lock the account after 5 attempts', async () => {
  await request(app).post('/api/auth/register').send({ name: 'Lock Me', email: 'lock@test.dev', password: PW, joinCode: f.settings.joinCode });
  for (let i = 0; i < 5; i++) {
    const r = await request(app).post('/api/auth/login').send({ email: 'lock@test.dev', password: 'Wrong1234' });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'Incorrect email or password');
  }
  const locked = await request(app).post('/api/auth/login').send({ email: 'lock@test.dev', password: PW });
  assert.equal(locked.status, 423);
  assert.equal((await request(app).post('/api/auth/login').send({ email: 'ghost@test.dev', password: PW })).body.error, 'Incorrect email or password');
});

test('protected routes require a valid token', async () => {
  assert.equal((await request(app).get('/api/structure/tree')).status, 401);
  assert.equal((await request(app).get('/api/structure/tree').set(bearer('garbage'))).status, 401);
});

test('role-based access: resident / manager / admin', async () => {
  const get = (t, url) => request(app).get(url).set(bearer(t));
  assert.equal((await get(f.resident.token, '/api/users')).status, 403);
  assert.equal((await get(f.manager.token, '/api/users')).status, 403);
  assert.equal((await get(f.admin.token, '/api/users')).status, 200);
  const post = (t, url, body) => request(app).post(url).set(bearer(t)).send(body);
  assert.equal((await post(f.resident.token, '/api/structure/buildings', { name: 'X' })).status, 403);
  assert.equal((await post(f.manager.token, '/api/structure/buildings', { name: 'X' })).status, 403);
  assert.equal((await post(f.resident.token, '/api/simulator/run', {})).status, 403);
  assert.equal((await post(f.manager.token, '/api/simulator/run', {})).status, 201);
  assert.equal((await request(app).put('/api/settings').set(bearer(f.manager.token)).send({ currency: 'USD' })).status, 403);
  assert.equal((await get(f.resident.token, '/api/settings')).body.joinCode, undefined); // join code is admin-only
  assert.ok((await get(f.admin.token, '/api/settings')).body.joinCode);
  // role changes apply immediately (token carries no authority)
  const { id } = f.resident; await f.A('patch', `/api/users/${id}`, { role: 'manager' });
  assert.equal((await get(f.resident.token, '/api/users')).status, 403);
  assert.equal((await post(f.resident.token, '/api/simulator/run', {})).status, 201);
  await f.A('patch', `/api/users/${id}`, { role: 'resident' });
});

test('residents only see their own unit; managers are limited to assigned buildings', async () => {
  const meters = await request(app).get('/api/structure/meters').set(bearer(f.resident.token));
  assert.deepEqual(meters.body.items.map((m) => m.name).sort(), ['Room 101 power', 'Room 101 water']);
  const other = await request(app).post('/api/readings').set(bearer(f.resident.token)).send({ meter: f.elec2._id, value: 1 });
  assert.equal(other.status, 404);
  const b2 = (await f.A('post', '/api/structure/buildings', { name: 'Wing B' })).body;
  await f.A('patch', `/api/users/${f.manager.id}`, { buildings: [b2._id] });
  assert.equal((await request(app).get('/api/structure/meters').set(bearer(f.manager.token))).body.total, 0);
  await f.A('patch', `/api/users/${f.manager.id}`, { buildings: [] });
  assert.equal((await request(app).get('/api/structure/meters').set(bearer(f.manager.token))).body.total, 3);
});

test('community isolation: another community cannot see or touch this data', async () => {
  const other = await registerCommunity(app, 'b');
  const tree = await request(app).get('/api/structure/tree').set(bearer(other.token));
  assert.equal(tree.body.buildings.length, 0);
  const r = await request(app).post('/api/readings').set(bearer(other.token)).send({ meter: f.elec._id, value: 1 });
  assert.equal(r.status, 404);
  assert.equal((await request(app).delete(`/api/structure/meters/${f.elec._id}`).set(bearer(other.token))).status, 404);
  assert.equal((await request(app).patch(`/api/users/${f.resident.id}`).set(bearer(other.token)).send({ role: 'admin' })).status, 404);
});

test('admin safeguards: cannot demote the last admin or self', async () => {
  const me = f.admin.user.id;
  assert.equal((await f.A('patch', `/api/users/${me}`, { role: 'resident' })).status, 400);
  assert.equal((await f.A('patch', `/api/users/${me}`, { active: false })).status, 400);
});

test('validation errors are user-friendly; unknown endpoints 404; password change signs out sessions', async () => {
  const r = await f.A('post', '/api/structure/meters', { name: '', type: 'gas', building: 'bad' });
  assert.equal(r.status, 400); assert.ok(r.body.error);
  assert.equal((await request(app).get('/api/nope').set(bearer(f.admin.token))).status, 404);
  const login = await request(app).post('/api/auth/login').send({ email: 'res-a@test.dev', password: PW });
  const cp = await request(app).post('/api/auth/change-password').set(bearer(login.body.accessToken)).send({ current: 'Wrong1234', next: 'NewPassw0rd' });
  assert.equal(cp.status, 400);
  const ok = await request(app).post('/api/auth/change-password').set(bearer(login.body.accessToken)).send({ current: PW, next: 'NewPassw0rd' });
  assert.equal(ok.status, 200);
  assert.equal((await request(app).post('/api/auth/refresh').set('Cookie', login.headers['set-cookie'])).status, 401);
});
