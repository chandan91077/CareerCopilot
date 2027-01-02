// Run after building the server and installing client and server dependencies.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { Server } = require('socket.io');
const { io } = require('../../client/node_modules/socket.io-client');
const { setupScreenShareSocket, issueShareTicket, endCall } = require('../dist/socket/screenShare.socket');
const { ScreenShareService } = require('../dist/services/screenShare.service');

test('signalling requires a ticket, pairs one viewer and closes both peers on stop', { timeout: 8000 }, async t => {
  const id = 'PREP-SAMPLE';
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  t.mock.method(ScreenShareService, 'getSession', async sessionId => ({
    sessionId, candidateId: 'example', status: 'active', expiresAt,
  }));
  const server = http.createServer();
  const sockets = new Server(server);
  setupScreenShareSocket(sockets);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const desktop = { Origin: 'http://127.0.0.1:58291', 'User-Agent': 'Electron/29.2.0' };
  const connect = (role, extraHeaders = desktop) => {
    const client = io('http://127.0.0.1:' + server.address().port + '/screen-share', {
      auth: { ticket: role ? issueShareTicket(id, role, expiresAt) : undefined },
      extraHeaders, reconnection: false, forceNew: true,
    });
    t.after(() => client.disconnect());
    return client;
  };
  t.after(() => { endCall(id); sockets.close(); });
  const web = connect('viewer', { Origin: 'https://portal.example', 'User-Agent': 'Chrome/131.0' });
  const [denied] = await once(web, 'connect_error');
  assert.match(denied.message, /Windows/);
  const [error] = await once(connect(), 'connect_error');
  assert.match(error.message, /join/);
  const host = connect('host');
  await once(host, 'connect');
  const ready = once(host, 'paired');
  const viewer = connect('viewer');
  await ready;
  const received = once(viewer, 'offer');
  host.emit('offer', { type: 'offer' });
  assert.deepEqual(await received, [{ type: 'offer' }]);
  assert.deepEqual(await once(connect('viewer'), 'ended'), ['occupied']);
  const left = once(host, 'peer-left');
  viewer.disconnect();
  await left;
  const replacement = connect('viewer');
  await once(replacement, 'paired');
  const ended = once(replacement, 'ended');
  host.emit('stop');
  assert.deepEqual(await ended, ['stopped']);
});
