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
  app.use('/screen-share', require('../dist/routes/screenShare.routes').default);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const desktop = { Origin: 'http://127.0.0.1:58291', 'User-Agent': 'Chrome/122.0 Electron/29.2.0' };
  function request(id, path, data, version = 0, client = desktop) {
    const headers = { 'Content-Type': 'application/json', ...client };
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

test('owner controls are protected, require confirmation and keep an audit trail', async t => {
  const { request, lookup, logs } = await fixture(t);
  const path = '/admin/users/' + user;
  const account = lookup(user);
  for (const [operation, body] of [
    ['sessions', { revokeSessions: true }],
    ['verification', { verified: true, confirmEmail: account.email }],
    ['archive', { archived: true, confirmEmail: account.email }],
  ]) {
    assert.equal((await request(admin, path + '/' + operation, body)).status, 403);
    assert.equal((await request(owner, '/admin/users/' + admin + '/' + operation, body)).status, 403);
    assert.equal((await request(owner, '/admin/users/' + owner + '/' + operation, body)).status, 403);
    assert.equal((await request(owner, path + '/' + operation, {})).status, 400);
  }
  assert.equal(logs.length, 0);
  assert.equal((await request(owner, path + '/sessions', { revokeSessions: true })).status, 200);
  assert.equal((await request(user, '/assistant/options')).status, 401);
  assert.equal((await request(user, '/assistant/options', undefined, 1)).status, 200);
  assert.equal(account.refreshToken, undefined);
  assert.equal((await request(owner, path + '/verification', { verified: true, confirmEmail: 'wrong@example.test' })).status, 400);
  assert.equal((await request(owner, path + '/verification', { verified: true, confirmEmail: account.email })).status, 200);
  assert.equal(account.isVerified, true);
  assert.equal(account.verificationToken, undefined);
  assert.equal((await request(owner, path + '/verification', { verified: false })).status, 200);
  assert.equal(account.isVerified, false);
  assert.deepEqual(logs.map(l => l.action), ['Revoked account sessions', 'Manually verified email', 'Removed email verification']);
});

test('archiving blocks access and restoring still requires a separate reactivation', async t => {
  const { request, lookup, logs } = await fixture(t);
  const path = '/admin/users/' + user;
  const target = lookup(user);
  assert.equal((await request(owner, path + '/archive', { archived: true })).status, 400);
  assert.equal((await request(owner, path + '/archive', { archived: true, confirmEmail: target.email })).status, 200);
  assert.equal(target.suspended, true);
  assert.equal(target.archived, true);
  assert.equal(target.plan, 'basic');
  assert.equal((await request(user, '/assistant/options')).status, 403);
  assert.equal((await request(admin, path + '/status', { suspended: false })).status, 409);
  assert.equal((await request(owner, path + '/role', { role: 'admin' })).status, 409);
  assert.equal((await request(owner, path + '/archive', { archived: false })).status, 200);
  assert.equal(target.suspended, true);
  assert.equal(target.archived, false);
  assert.equal((await request(user, '/assistant/options', undefined, 2)).status, 403);
  assert.equal((await request(admin, path + '/status', { suspended: false })).status, 200);
  assert.equal((await request(user, '/assistant/options')).status, 401);
  assert.equal((await request(user, '/assistant/options', undefined, 3)).status, 200);
  assert.equal(logs.length, 3);
});

test('account activity is filtered by target, and counts require current admin rights', async t => {
  const { request } = await fixture(t);
  assert.equal((await request(user, '/admin/users/counts')).status, 403);
  assert.equal((await request(user, '/admin/logs?targetId=' + user)).status, 403);
  assert.equal((await request(admin, '/admin/logs?targetId=invalid')).status, 400);
  let filter;
  t.mock.method(AdminLog, 'find', query => {
    filter = query;
    const cursor = { select: () => cursor, sort: () => cursor, limit: () => cursor, lean: async () => [] };
    return cursor;
  });
  assert.equal((await request(admin, '/admin/logs?targetId=' + user)).status, 200);
  assert.deepEqual(filter, { targetId: user });
});

test('directory filters keep the archive separate and only allow supported sort keys', async t => {
  const { request } = await fixture(t);
  const queries = [];
  t.mock.method(User, 'countDocuments', async filter => {
    queries.push(filter);
    if (filter.archived === true) return 1;
    return filter.suspended === true || filter.isVerified ? 2 : 7;
  });
  const counts = await request(admin, '/admin/users/counts');
  assert.deepEqual(await counts.json(), { total: 7, active: 5, suspended: 2, unverified: 2, archived: 1 });
  assert.deepEqual(queries.slice(0, 3).map(q => q.archived), Array(3).fill({ $ne: true }));
  let filter, order;
  t.mock.method(User, 'find', query => {
    filter = query;
    const cursor = { select: () => cursor, sort: s => { order = s; return cursor; },
      skip: () => cursor, limit: () => cursor, lean: async () => [] };
    return cursor;
  });
  const search = await request(admin, '/admin/users?q=' + user + '&role=user&verification=unverified&status=active&sort=email');
  assert.equal(search.status, 200);
  assert.deepEqual(filter, { archived: { $ne: true }, suspended: { $ne: true }, isVerified: { $ne: true },
    $and: [{ _id: user }], role: 'user', _id: { $ne: owner } });
  assert.deepEqual(order, { email: 1, _id: 1 });
  assert.equal((await request(admin, '/admin/users?status=archived&sort=unknown')).status, 200);
  assert.deepEqual(filter, { archived: true });
  assert.deepEqual(order, { createdAt: -1, _id: -1 });
});

test('browser sessions keep admin access but cannot use desktop endpoints', async t => {
  const { request } = await fixture(t);
  const browser = { Origin: 'https://portal.example', 'User-Agent': 'Chrome/131.0' };
  assert.equal((await request(admin, '/admin/session', undefined, 0, browser)).status, 200);
  for (const path of ['/assistant/ask', '/assistant/transcribe', '/assistant/analyze-screen',
      '/screen-share/create', '/screen-share/join', '/screen-share/stop']) {
    const response = await request(user, path, {}, 0, browser);
    assert.equal(response.status, 403, path);
    assert.match((await response.json()).message, /Windows/);
  }
  const local = { Origin: 'http://127.0.0.1:5174', 'User-Agent': 'Electron/29.2.0' };
  const options = async headers => (await request(user, '/assistant/options', undefined, 0, headers)).status;
  assert.equal(await options(local), 200);
  assert.equal(await options({ ...local, Origin: browser.Origin }), 403);
  assert.equal(await options({ ...browser, Origin: local.Origin }), 403);
  assert.equal(await options({}), 403);
  assert.equal((await request(user, '/screen-share/active', undefined, 0, browser)).status, 403);
});
