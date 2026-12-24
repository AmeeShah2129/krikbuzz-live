// The WebSocket hub: keeps the list of viewers and sends them every message.
const { WebSocketServer } = require('ws');
const pool = require('./db');
const matchData = require('./services/matchData');

const PING_MS = 30000;
const MAX_WAITING_BYTES = 1024 * 1024;

const rooms = new Map(); // matchId -> Set of connections

function deliver(ws, msg, text = JSON.stringify(msg)) {
  if (msg.type === 'ball') {
    if (msg.seq <= ws.lastSeq) return; // already sent
    ws.lastSeq = msg.seq;
  }
  if (ws.readyState !== 1) return;
  // A viewer who can't keep up is dropped. They reconnect and replay what they missed.
  if (ws.bufferedAmount > MAX_WAITING_BYTES) return ws.terminate();
  ws.send(text);
}

function broadcast(matchId, msg) {
  const text = JSON.stringify(msg);
  for (const ws of rooms.get(matchId) || []) {
    if (ws.replaying) ws.buffer.push(msg);
    else deliver(ws, msg, text);
  }
}

const viewerCount = (matchId) => rooms.get(matchId)?.size || 0;

// Sends every ball after `since`. Live messages wait in ws.buffer meanwhile,
// so nothing is lost and nothing arrives out of order.
async function replay(ws, matchId, since) {
  ws.replaying = true;
  ws.lastSeq = since;
  try {
    const { rows } = await pool.query(
      'SELECT * FROM balls WHERE match_id=$1 AND seq > $2 ORDER BY seq ASC',
      [matchId, since]
    );
    for (const ball of rows) deliver(ws, { type: 'ball', ...ball });
    ws.replaying = false;
    for (const msg of ws.buffer) deliver(ws, msg);
    ws.buffer = [];
  } catch (e) {
    console.error('replay failed', e.message);
    ws.close(1011, 'replay failed');
  }
}

function attach(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

  wss.on('connection', (ws, req) => {
    ws.on('error', () => {});
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    const params = new URL(req.url, 'http://localhost').searchParams;
    const matchId = params.get('matchId') || 'demo';
    const data = matchData.get(matchId);
    if (!data) return ws.close(4404, 'Match not found');

    ws.lastSeq = 0;
    ws.buffer = [];
    ws.replaying = false;
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(ws);
    ws.on('close', () => rooms.get(matchId).delete(ws));

    // No `since` means a new viewer: live balls only.
    if (params.has('since')) {
      const since = Math.max(0, parseInt(params.get('since'), 10) || 0);
      replay(ws, matchId, Math.min(since, data.lastSeq));
    }
  });

  // Drop connections that stopped answering, for example a phone that lost signal.
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, PING_MS).unref();

  return wss;
}

module.exports = { attach, broadcast, viewerCount };
