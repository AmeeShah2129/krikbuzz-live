const pool = require('../db');
const { addBall } = require('./balls');
const { broadcast } = require('../hub');

const INTERVAL_MS = 2000;
const MAX_LEGAL_BALLS = 30;
const KEEP_BALLS = 1800; // about 1 hour of history

const BATTERS = ['Rohit', 'Gill', 'Kohli', 'Iyer', 'Pant', 'Hardik', 'Jadeja', 'Ashwin', 'Shami', 'Bumrah', 'Siraj'];
const BOWLERS = ['Starc', 'Cummins', 'Hazlewood', 'Zampa', 'Maxwell'];

const OUTCOMES = [
  { w: 35, runs: 0 }, { w: 25, runs: 1 }, { w: 8, runs: 2 }, { w: 1, runs: 3 },
  { w: 12, runs: 4 }, { w: 6, runs: 6 }, { w: 5, wicket: true },
  { w: 5, wide: true }, { w: 3, noball: true },
];

function pick() {
  const total = OUTCOMES.reduce((a, o) => a + o.w, 0);
  let r = Math.random() * total;
  for (const o of OUTCOMES) {
    if ((r -= o.w) < 0) return o;
  }
  return OUTCOMES[0];
}

async function nextState(matchId) {
  const { rows } = await pool.query(
    'SELECT innings FROM balls WHERE match_id=$1 ORDER BY seq DESC LIMIT 1', [matchId]);
  if (!rows[0]) return { innings: 1, legal: 0, wickets: 0 };
  const innings = rows[0].innings;
  const { rows: s } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE is_legal) AS legal,
            COUNT(*) FILTER (WHERE is_wicket) AS wickets
     FROM balls WHERE match_id=$1 AND innings=$2`, [matchId, innings]);
  const legal = Number(s[0].legal);
  const wickets = Number(s[0].wickets);
  if (legal >= MAX_LEGAL_BALLS || wickets >= 10) return { innings: innings + 1, legal: 0, wickets: 0 };
  return { innings, legal, wickets };
}

const stateCache = new Map();

// The demo match never ends, so delete balls older than the last KEEP_BALLS.
function pruneOldBalls(matchId, lastSeq) {
  if (lastSeq % 50 !== 0) return;
  pool
    .query('DELETE FROM balls WHERE match_id=$1 AND seq <= $2', [matchId, lastSeq - KEEP_BALLS])
    .catch((e) => console.error('prune failed:', e.message));
}

async function doEmit(matchId) {
  let st = stateCache.get(matchId) || (await nextState(matchId));
  if (st.legal >= MAX_LEGAL_BALLS || st.wickets >= 10) {
    st = { innings: st.innings + 1, legal: 0, wickets: 0 };
  }
  const o = pick();
  const extra = o.wide ? 'wide' : o.noball ? 'noball' : null;
  const ball = {
    innings: st.innings,
    over_no: Math.floor(st.legal / 6) + 1,
    ball_in_over: (st.legal % 6) + 1,
    batter: BATTERS[Math.min(st.wickets, 10)],
    bowler: BOWLERS[Math.floor(st.legal / 6) % BOWLERS.length],
    runs_bat: o.runs || 0,
    extras: extra ? 1 : 0,
    extra_type: extra,
    is_wicket: !!o.wicket,
    is_legal: !extra,
  };
  try {
    const row = await addBall(matchId, ball);
    stateCache.set(matchId, {
      innings: st.innings,
      legal: st.legal + (row.is_legal ? 1 : 0),
      wickets: st.wickets + (row.is_wicket ? 1 : 0),
    });
    broadcast(matchId, { type: 'ball', ...row });
    pruneOldBalls(matchId, row.seq);
    return row;
  } catch (e) {
    stateCache.delete(matchId);
    throw e;
  }
}

let chain = Promise.resolve();
function emitNext(matchId) {
  const p = chain.then(() => doEmit(matchId));
  chain = p.catch(() => {});
  return p;
}

let running = false;
function start(matchId) {
  if (running) return;
  running = true;
  const loop = async () => {
    const t0 = Date.now();
    try { await emitNext(matchId); }
    catch (e) { console.error('simulator error:', e.message); }
    setTimeout(loop, Math.max(0, INTERVAL_MS - (Date.now() - t0)));
  };
  loop();
}
module.exports = { start, emitNext };