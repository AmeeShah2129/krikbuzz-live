const { WebSocketServer } = require('ws');
const pool = require('./db');

const rooms = new Map();

function deliver(ws, msg) {
  if (msg.type === 'ball') {
    if (msg.seq <= ws.lastSeq) return;
    ws.lastSeq = msg.seq;
  }
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(matchId, msg) {
  for (const ws of rooms.get(matchId) || []) {
    if (ws.replaying) ws.buffer.push(msg);
    else deliver(ws, msg);
  }
}

function attach(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const since = parseInt(url.searchParams.get('since'), 10) || 0;

    ws.lastSeq = since;
    ws.replaying = true;
    ws.buffer = [];

    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(ws);
    ws.on('close', () => rooms.get(matchId)?.delete(ws));
    ws.on('error', () => {});
    if (!url.searchParams.has('since')) {
      ws.replaying = false;
      ws.buffer = [];
      return;
    }
    try {
      const { rows } = await pool.query(
        'SELECT * FROM balls WHERE match_id=$1 AND seq > $2 ORDER BY seq ASC',
        [matchId, since]
      );
      for (const r of rows) deliver(ws, { type: 'ball', ...r });
      ws.replaying = false;
      for (const m of ws.buffer) deliver(ws, m);
      ws.buffer = [];
    } catch (e) {
      console.error('replay failed', e.message);
      ws.close(1011, 'replay failed');
    }
  });
}

module.exports = { attach, broadcast };