const test = require('node:test');
const assert = require('node:assert/strict');
const { setupPermissions } = require('./media');

function harness(platform = 'win32', sources = [{ id: 'screen:1' }]) {
  const frame = {};
  const contents = { mainFrame: frame };
  const win = { isDestroyed: () => false, webContents: contents };
  const origin = 'http://127.0.0.1:58291';
  const handlers = {};
  setupPermissions({
    setPermissionCheckHandler: fn => { handlers.check = fn; },
    setPermissionRequestHandler: fn => { handlers.ask = fn; },
    setDisplayMediaRequestHandler: fn => { handlers.capture = fn; },
  }, { getSources: async () => sources }, () => win, () => origin, platform);
  const request = (overrides = {}) => new Promise(resolve => handlers.capture({
    frame, securityOrigin: origin, userGesture: true, audioRequested: true, ...overrides,
  }, resolve));
  return { request, contents, origin, handlers };
}

test('Windows system audio explicitly requests loopback', async () => {
  const { request } = harness();
  assert.deepEqual(await request(), { video: { id: 'screen:1' }, audio: 'loopback' });
});

test('invalid or unsupported capture requests do not silently select a screen', async () => {
  const { request } = harness();
  for (const change of [{ userGesture: false }, { frame: {} }, { securityOrigin: 'https://example.com' }, { audioRequested: false }]) {
    assert.deepEqual(await request(change), {});
  }
  assert.deepEqual(await harness('darwin').request(), {});
  assert.deepEqual(await harness('win32', []).request(), {});
});

test('only the local app can receive media permissions', () => {
  const { contents, handlers, origin } = harness();
  assert.equal(handlers.check(contents, 'media', origin), true);
  assert.equal(handlers.check(contents, 'media', 'https://example.com'), false);
  assert.equal(handlers.check({}, 'media', origin), false);
  handlers.ask(contents, 'media', allowed => assert.equal(allowed, true), { requestingUrl: origin + '/assistant' });
});
