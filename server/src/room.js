// One Durable Object per room: live delivery over WebSocket (hibernation API, so idle rooms cost nothing).
// It stores nothing: messages live in D1. The Worker checks the token and room access before connecting.
export class RoomHub {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/connect') {
      if (request.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const pair = new WebSocketPair();
      // tagged with the user, so leaving the group / deleting the account closes this socket
      const user = request.headers.get('x-hisn-user') || '';
      this.state.acceptWebSocket(pair[1], user ? [user] : []);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const payload = await request.text();
      let ev = null;
      try { ev = JSON.parse(payload); } catch (e) { ev = null; }
      if (ev && ev.type === 'evict' && ev.user) {
        for (const ws of this.state.getWebSockets(ev.user)) {
          try { ws.close(4003, 'left'); } catch (e) { /* already closed */ }
        }
        return new Response('ok');
      }
      for (const ws of this.state.getWebSockets()) {
        try { ws.send(payload); } catch (e) { /* closed socket */ }
      }
      return new Response('ok');
    }
    return new Response('not found', { status: 404 });
  }

  // Clients only listen; anything they send is ignored (messages go through POST, which is checked).
  webSocketMessage() {}

  webSocketClose(ws, code) {
    try { ws.close(code, 'bye'); } catch (e) { /* already closed */ }
  }
}

export async function broadcast(env, roomId, event) {
  if (!env.ROOMS) return;
  const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
  await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(event) });
}
