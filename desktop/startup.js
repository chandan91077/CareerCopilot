// A Chromium error page can fire ready-to-show. Only enable mouse input once
// the trusted main frame has actually mounted the login screen or assistant.
function watchOverlay(win, origin, { onReady, onError, onQuit, timeoutMs = 30000 }) {
  const contents = win.webContents;
  let timeout;
  let ready = false;
  let failed = false;

  function block() {
    ready = false;
    win.setIgnoreMouseEvents(true);
    if (win.isVisible()) win.hide();
  }

  function fail(reason) {
    if (failed || win.isDestroyed()) return;
    failed = true;
    clearTimeout(timeout);
    block();
    onError(reason);
  }

  function waitForUI() {
    if (failed || win.isDestroyed()) return;
    block();
    clearTimeout(timeout);
    timeout = setTimeout(() => fail('The interface did not render in time.'), timeoutMs);
  }

  win.once('closed', () => clearTimeout(timeout));
  win.on('show', () => {
    if (!ready) win.hide();
  });
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) waitForUI();
  });
  contents.on('did-fail-load', (_event, code, reason, _url, mainFrame) => {
    // Chromium cancels superseded navigations with ERR_ABORTED.
    if (mainFrame && code !== -3) fail(reason || 'Page load failed (' + code + ')');
  });
  contents.on('render-process-gone', waitForUI);
  function fromApp(frame) {
    return !failed && !win.isDestroyed() && frame && frame === contents.mainFrame && frame.url.startsWith(origin + '/');
  }
  contents.ipc.on('request-quit', ({ senderFrame }) => {
    if (ready && fromApp(senderFrame)) onQuit();
  });
  contents.ipc.on('overlay-rendered', ({ senderFrame }, mounted) => {
    if (!fromApp(senderFrame)) return;
    if (!mounted) return waitForUI();
    if (ready) return;
    clearTimeout(timeout);
    ready = true;
    win.setIgnoreMouseEvents(false);
    onReady();
  });

  return function loadAssistant() {
    waitForUI();
    return win.loadURL(origin + '/assistant').catch(error => {
      if (error.code !== 'ERR_ABORTED') fail(error.message);
    });
  };
}

module.exports = { watchOverlay };
