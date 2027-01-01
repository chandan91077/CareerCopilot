function setupPermissions(session, desktopCapturer, getWindow, appOrigin, platform) {
  const allowed = (contents, permission, origin) => {
    const mainWindow = getWindow();
    return mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents &&
    ['media', 'display-capture', 'clipboard-sanitized-write'].includes(permission) &&
    (origin === appOrigin() || origin?.startsWith(appOrigin() + '/'));
  };

  session.setPermissionCheckHandler((contents, permission, origin) =>
    !!allowed(contents, permission, origin));
  session.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(!!allowed(contents, permission, details.requestingUrl)));

  session.setDisplayMediaRequestHandler(async (request, callback) => {
    const mainWindow = getWindow();
    if (!mainWindow || mainWindow.isDestroyed() || request.frame !== mainWindow.webContents.mainFrame ||
        request.securityOrigin?.replace(/\/$/, '') !== appOrigin() || !request.userGesture || !request.audioRequested ||
        platform !== 'win32') return callback({});
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'], thumbnailSize: { width: 0, height: 0 }
      });
      // getDisplayMedia requires video. The renderer immediately stops that track.
      if (!sources.length || mainWindow.isDestroyed() || request.frame !== mainWindow.webContents.mainFrame) return callback({});
      callback({ video: sources[0], audio: 'loopback' });
    } catch {
      callback({});
    }
  });
}

module.exports = { setupPermissions };
