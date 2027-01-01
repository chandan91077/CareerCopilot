const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { watchOverlay } = require('./startup');

const origin = 'http://127.0.0.1:5174';
function harness(t, timeoutMs = 10000) {
  const errors = [];
  const contents = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    mainFrame: { url: origin + '/assistant' },
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    visible: false,
    ignored: false,
    isDestroyed: () => false,
    isVisible: () => win.visible,
    show() { this.visible = true; this.emit('show'); },
    hide() { this.visible = false; },
    setIgnoreMouseEvents(value) { this.ignored = value; },
    async loadURL(url) { assert.equal(url, contents.mainFrame.url); },
  });
  t.after(() => win.emit('closed'));
  const onQuit = t.mock.fn();
  const load = watchOverlay(win, origin, {
    onQuit,
    onReady: () => win.show(),
    onError: reason => errors.push(reason),
    timeoutMs,
  });
  function render(mounted = true, senderFrame = contents.mainFrame) {
    contents.ipc.emit('overlay-rendered', { senderFrame }, mounted);
  }
  function check(visible) {
    assert.equal(win.visible, visible);
    assert.equal(win.ignored, !visible);
  }
  return { win, contents, load, errors, render, check, onQuit };
}

test('only a mounted local overlay can request the quit dialog', async t => {
  const { contents, load, render, onQuit } = harness(t);
  const quit = (senderFrame = contents.mainFrame) => contents.ipc.emit('request-quit', { senderFrame });
  await load();
  quit();
  render();
  quit({ url: origin + '/assistant' });
  contents.mainFrame.url = origin + '0/assistant';
  quit();
  assert.equal(onQuit.mock.callCount(), 0);
  contents.mainFrame.url = origin + '/assistant';
  quit();
  assert.equal(onQuit.mock.callCount(), 1);
});

test('connection refused cannot leave an invisible window capturing clicks', async t => {
  const { win, contents, load, errors, render, check } = harness(t);
  win.loadURL = async () => {
    contents.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', origin, true);
    throw new Error('ERR_CONNECTION_REFUSED');
  };
  await load();
  win.emit('ready-to-show');
  win.show();
  render();
  check(false);
  assert.deepEqual(errors, ['ERR_CONNECTION_REFUSED']);
});

test('only the rendered local main frame can activate the window', async t => {
  const { contents, load, errors, render, check } = harness(t);
  await load();
  render(true, { url: origin + '/assistant' });
  contents.mainFrame.url = origin + '0/assistant';
  render();
  check(false);
  contents.mainFrame.url = origin + '/login';
  render();
  check(true);
  contents.emit('did-fail-load', {}, -1, 'subframe', origin, false);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  check(true);
  assert.deepEqual(errors, []);
});

test('reload, empty UI and crash release clicks until the next render', async t => {
  const { contents, load, render, check } = harness(t);
  await load();
  render();
  check(true);
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  check(false);
  render();
  check(true);
  render(false);
  check(false);
  render();
  check(true);
  contents.emit('render-process-gone');
  check(false);
});

test('missing React bundle times out without revealing a blank window', async t => {
  const { load, errors, check } = harness(t, 5);
  await load();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(errors[0], /did not render/);
  check(false);
});
