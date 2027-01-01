const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const { accessKey } = require('../dist/middleware/auth.middleware');
const { User, Profile, AdminLog } = require('../dist/models');
const ScreenShareSession = require('../dist/models/ScreenShareSession').default;
const owner = '1'.repeat(24);
const admin = '2'.repeat(24);
const user = '3'.repeat(24);

async function fixture(t) {
  const before = process.env.ADMIN_OWNER_ID;
  process.env.ADMIN_OWNER_ID = owner;
  t.after(() => { if (before) process.env.ADMIN_OWNER_ID = before; else delete process.env.ADMIN_OWNER_ID; });
  const accounts = [owner, admin, user].map(id => ({
    _id: id, email: id[0] + '@example.test', role: id === admin ? 'admin' : 'user',
    plan: 'basic', sessionVersion: 0, updatedAt: new Date(), suspended: false,
    passwordHash: 'private', refreshToken: 'private', verificationToken: 'private', resetPasswordToken: 'private',
  }));
  const logs = [];
  const lookup = id => accounts.find(row => id === row._id);
  t.mock.method(User, 'findById', id => ({ select: () => ({ lean: async () => lookup(id) }) }));
  t.mock.method(User, 'find', () => {
    const cursor = { select: () => cursor, sort: () => cursor, skip: () => cursor, limit: () => cursor, lean: async () => accounts };
    return cursor;
  });
  t.mock.method(User, 'countDocuments', async () => accounts.length);
  t.mock.method(AdminLog, 'create', async entry => logs.push(entry));
  t.mock.method(ScreenShareSession, 'updateMany', async () => ({}));
  t.mock.method(User, 'updateOne', async (filter, update) => {
    const target = lookup(filter._id);
    if (!target || filter.role !== target.role || filter.updatedAt !== target.updatedAt) return { matchedCount: 0 };
    Object.assign(target, update.$set);
    for (const key of Object.keys(update.$unset || {})) delete target[key];
    target.sessionVersion += update.$inc?.sessionVersion || 0;
    return { matchedCount: 1 };
  });
  const app = express();
  app.use(express.json());
  for (const name of ['admin', 'auth', 'assistant', 'payment']) app.use('/' + name, require('../dist/routes/' + name + '.routes').default);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  function request(id, path, data, version = 0) {
    const headers = { 'Content-Type': 'application/json' };
    if (id) headers.Authorization = 'Bearer ' + jwt.sign({ id, version, kind: 'access' }, accessKey, { expiresIn: 60 });
    return fetch('http://127.0.0.1:' + server.address().port + path, {
      headers, method: data ? (path.startsWith('/admin') ? 'PUT' : 'POST') : 'GET', body: JSON.stringify(data),
    });
  }
  return { request, lookup, logs };
}

test('admin access uses the current database role and never returns auth fields', async t => {
  const { request, lookup } = await fixture(t);
  assert.equal((await request(null, '/admin/users')).status, 401);
  assert.equal((await request(user, '/admin/users')).status, 403);
  assert.equal((await request(null, '/assistant/ask', {})).status, 401);
  const result = await (await request(admin, '/admin/users')).json();
  assert.equal(result.users.length, 3);
  assert.equal(result.users[0].owner, true);
  assert.ok(!JSON.stringify(result).includes('private'));
  lookup(admin).role = 'user';
  assert.equal((await request(admin, '/admin/session')).status, 403);
});

test('admins suspend regular accounts only and reactivation does not restore old sessions', async t => {
  const { request, lookup, logs } = await fixture(t);
  const status = (id, suspended) => request(admin, '/admin/users/' + id + '/status', { suspended });
  assert.equal((await status(admin, true)).status, 403);
  assert.equal((await status(owner, true)).status, 403);
  assert.equal((await status(user, 'false')).status, 400);
  assert.equal((await status(user, true)).status, 200);
  assert.equal(lookup(user).refreshToken, undefined);
  assert.equal((await request(user, '/assistant/ask', {})).status, 403);
  assert.equal((await status(user, false)).status, 200);
  assert.equal((await request(user, '/assistant/options')).status, 401);
  assert.equal((await request(user, '/assistant/options', undefined, 2)).status, 200);
  assert.deepEqual(logs.map(item => item.targetId), [user, user]);
});

test('only owner can assign roles and plans, with self and stale update protection', async t => {
  const { request, lookup, logs } = await fixture(t);
  const path = '/admin/users/' + user;
  assert.equal((await request(admin, path + '/role', { role: 'admin' })).status, 403);
  assert.equal((await request(admin, path + '/plan', { plan: 'premium' })).status, 403);
  assert.equal((await request(admin, '/admin/prompts', {})).status, 403);
  assert.equal((await request(owner, '/admin/users/' + owner + '/role', { role: 'user' })).status, 403);
  assert.equal((await request(owner, path + '/role', { role: 'owner' })).status, 400);
  assert.equal((await request(owner, path + '/role', { role: 'admin', updatedAt: 'stale' })).status, 409);
  assert.equal((await request(owner, path + '/role', { role: 'admin' })).status, 200);
  assert.equal(lookup(user).role, 'admin');
  assert.equal((await request(owner, path + '/status', { suspended: true })).status, 403);
  assert.equal((await request(owner, path + '/role', { role: 'user' })).status, 200);
  assert.equal(logs.length, 2);
});

test('manual plans affect access without changing billing and can be removed', async t => {
  const { request, lookup } = await fixture(t);
  const path = '/admin/users/' + user + '/plan';
  assert.equal((await request(owner, path, { plan: 'other' })).status, 400);
  for (const plan of ['premium', 'basic', 'free']) {
    assert.equal((await request(owner, path, { plan })).status, 200);
    assert.equal((await (await request(user, '/payment/status')).json()).plan, plan);
    assert.equal(lookup(user).plan, 'basic');
    assert.equal((await request(user, '/payment/cashfree/create-order', { planType: 'basic' })).status, 409);
  }
  assert.equal((await request(owner, path, { plan: 'billing' })).status, 200);
  assert.equal(lookup(user).planOverride, undefined);
  assert.equal(lookup(user).plan, 'basic');
});

test('signup is always a user even if the request supplies a role', async t => {
  const { request } = await fixture(t);
  t.mock.method(User, 'findOne', async () => null);
  t.mock.method(User.prototype, 'save', async function() { return this; });
  t.mock.method(Profile.prototype, 'save', async function() { return this; });
  t.mock.method(console, 'log', () => {});
  const response = await request(null, '/auth/register', {
    email: 'student@example.test', firstName: 'Test', lastName: 'Account', targetRole: 'Engineer',
    password: require('node:crypto').randomUUID(), role: 'admin',
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).user.role, 'user');
});

test('suspended accounts cannot sign in or refresh, and role changes invalidate refresh tokens', async t => {
  const { request, lookup } = await fixture(t);
  const account = lookup(user);
  const password = require('node:crypto').randomUUID();
  account.passwordHash = require('bcryptjs').hashSync(password, 4);
  account.save = async () => {};
  t.mock.method(User, 'findOne', async () => account);
  t.mock.method(Profile, 'findOne', async () => null);
  const login = () => request(null, '/auth/login', { email: account.email, password });
  const session = await (await login()).json();
  assert.equal(session.user.role, 'user');
  const refresh = () => request(null, '/auth/refresh', { refreshToken: session.refreshToken });
  // The fixture normally returns a query for the access middleware.
  t.mock.method(User, 'findById', () => Promise.resolve(account));
  assert.equal((await refresh()).status, 200);
  account.suspended = true;
  assert.equal((await login()).status, 403);
  assert.equal((await refresh()).status, 401);
  account.suspended = false;
  account.sessionVersion++;
  assert.equal((await refresh()).status, 401);
});

test('owner privileges disappear when the configured ID is removed', async t => {
  const { request } = await fixture(t);
  assert.equal((await (await request(owner, '/admin/session')).json()).owner, true);
  delete process.env.ADMIN_OWNER_ID;
  assert.equal((await request(owner, '/admin/session')).status, 403);
  assert.equal((await (await request(admin, '/admin/session')).json()).owner, false);
  assert.equal((await request(admin, '/admin/users/' + user + '/plan', { plan: 'basic' })).status, 403);
});
