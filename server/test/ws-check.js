// Checks the live WebSocket feed: timing, no-since, reconnect and many clients.
// Usage: node test/ws-check.js [baseUrl] [clients] [matchId]
const WebSocket = require('ws');

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
const CLIENTS = Number(process.argv[3] || 50);
const matchId = process.argv[4] || 'demo';
const wsBase = base.replace(/^http/, 'ws');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;

function report(ok, name, detail) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
}

async function getLastSeq() {
  const res = await fetch(`${base}/api/matches`, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`/api/matches returned ${res.status}`);
  const match = (await res.json()).matches.find((m) => m.id === matchId);
  if (!match) throw new Error(`Match "${matchId}" not found`);
  return Number(match.lastSeq);
}

// Opens a socket and records every ball with the time it arrived.
function connect(since) {
  const query = `matchId=${encodeURIComponent(matchId)}` + (since === undefined ? '' : `&since=${since}`);
  const ws = new WebSocket(`${wsBase}/ws?${query}`, { handshakeTimeout: 15000 });
  const client = { ws, balls: [], closedEarly: false, stopping: false };
  ws.on('message', (data) => {
    const msg = JSON.parse(data);
    if (msg.type === 'ball') {
      client.balls.push({ seq: msg.seq, at: Date.now(), created: Date.parse(msg.created_at) });
    }
  });
  ws.on('close', () => { client.closedEarly = !client.stopping; });
  client.stop = () => { client.stopping = true; ws.terminate(); };
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(client));
    ws.on('error', reject);
  });
}

async function waitForBalls(client, count, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (client.balls.length < count && Date.now() < end) await sleep(20);
  return client.balls.length >= count;
}

// Returns a description of the first gap, repeat or reordering, or null.
function sequenceError(balls) {
  for (let i = 1; i < balls.length; i++) {
    if (balls[i].seq !== balls[i - 1].seq + 1) {
      return `seq ${balls[i - 1].seq} was followed by ${balls[i].seq}`;
    }
  }
  return null;
}

async function testLiveOnly() {
  const before = await getLastSeq();
  const client = await connect();
  await waitForBalls(client, 8, 25000);
  client.stop();
  const { balls } = client;
  if (!balls.length) return report(false, 'No since', 'no balls arrived in 25s');

  report(balls[0].seq > before, 'No since = live only', `latest was ${before}, first received ${balls[0].seq}`);

  const gaps = balls.slice(1).map((b, i) => b.at - balls[i].at);
  const slowest = Math.max(...gaps);
  report(balls.length >= 8 && slowest <= 3000, 'Ball timing', `${balls.length} balls, slowest gap ${(slowest / 1000).toFixed(2)}s (limit 3s)`);
}

async function testReconnect() {
  const first = await connect((await getLastSeq()) - 2);
  await waitForBalls(first, 4, 15000);
  first.stop();
  if (!first.balls.length) return report(false, 'Reconnect', 'no balls before the disconnect');
  const last = first.balls.at(-1).seq;

  console.log(`      disconnected at seq ${last}, waiting 15s...`);
  await sleep(15000);
  const missed = (await getLastSeq()) - last;

  const second = await connect(last);
  await waitForBalls(second, missed + 4, 20000);
  second.stop();
  const { balls } = second;
  if (!balls.length) return report(false, 'Reconnect', 'no balls after reconnecting');

  report(balls[0].seq === last + 1, 'Reconnect starts at the right ball', `expected ${last + 1}, got ${balls[0].seq}`);
  const error = sequenceError([...first.balls, ...balls]);
  const enough = missed > 0 && balls.length >= missed + 4;
  report(!error && enough, 'Reconnect has no gaps or repeats', error || `${missed} missed, ${balls.length} received including live balls`);
}

async function testManyClients() {
  const results = await Promise.allSettled(Array.from({ length: CLIENTS }, () => connect()));
  const clients = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  report(clients.length === CLIENTS, `${CLIENTS} clients connect`, `${clients.length} connected`);
  if (!clients.length) return;

  // Ignore balls sent while some clients were still connecting.
  const start = Math.max(0, ...clients.flatMap((c) => c.balls.map((b) => b.seq)));
  await sleep(20000);
  const end = Math.max(0, ...clients.flatMap((c) => c.balls.map((b) => b.seq)));
  await sleep(1500);
  const dropped = clients.filter((c) => c.closedEarly).length;
  clients.forEach((c) => c.stop());

  const lists = clients.map((c) => c.balls.filter((b) => b.seq > start && b.seq <= end));
  const from = Math.min(...lists.flat().map((b) => b.seq));
  const expected = end - from + 1;
  const bad = lists.filter((l) => l.length !== expected || l[0].seq !== from || sequenceError(l)).length;
  report(expected >= 1 && !bad && !dropped, 'Every client gets every ball', `${lists.flat().length ? expected : 0} balls, ${bad} clients with problems, ${dropped} dropped`);
  if (!lists.flat().length) return;

  let spread = 0;
  for (let seq = from; seq <= end; seq++) {
    const times = lists.flatMap((l) => l.filter((b) => b.seq === seq).map((b) => b.at));
    spread = Math.max(spread, Math.max(...times) - Math.min(...times));
  }
  report(spread < 1000, 'First to last client', `${spread}ms at worst (limit 1000ms)`);

  const delays = lists.flat().map((b) => b.at - b.created).sort((a, b) => a - b);
  console.log(`INFO  created_at to arrival: median ${delays[Math.floor(delays.length / 2)]}ms, worst ${delays.at(-1)}ms (only accurate if your PC clock is)`);
}

(async () => {
  console.log(`Testing ${base}, match "${matchId}". Takes about 75 seconds.\n`);
  await testLiveOnly();
  await testReconnect();
  await testManyClients();
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  const reason = e.message === 'fetch failed' ? `cannot reach ${base}. Is the server running?` : e.message;
  console.error('Test stopped:', reason || e.code || e);
  process.exit(1);
});
