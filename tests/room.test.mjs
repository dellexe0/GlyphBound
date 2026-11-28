import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomMultiplayer } from '../src/net/RoomMultiplayer.js';

test('two real room instances exchange seed, player state and game messages over BroadcastChannel', async () => {
  const OriginalSocket = globalThis.WebSocket;
  // Avoid public network traffic in the integration test.
  globalThis.WebSocket = class { constructor() { this.readyState = 0; this.bufferedAmount = 0; } close() {} };
  const host = new RoomMultiplayer({}), guest = new RoomMultiplayer({});
  let synced = null, received = null;
  guest.onRealmSync = seed => synced = seed; guest.onGame = message => received = message;
  try {
    const code = host.createRoom(501230, 'Host'); guest.joinRoom(code, 'Guest');
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(synced, 501230); assert.equal(guest.hostId, host.myId);
    host.tick(100, { x: 10, y: 20, scene: 'surface' });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(guest.remoteMap.get(host.myId).x, 10);
    host.sendGame({ action: 'snapshot', time: 1 });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(received.action, 'snapshot'); assert.equal(received.senderId, host.myId);
    host.disconnect(); assert.equal(host.roomCode, ''); assert.equal(host.remoteMap.size, 0);
  } finally { host.disconnect(); guest.disconnect(); globalThis.WebSocket = OriginalSocket; }
});
