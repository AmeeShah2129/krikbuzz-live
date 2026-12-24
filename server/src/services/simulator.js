const pool = require('../db');
const hub = require('../hub');
const matchData = require('./matchData');
const { addNextBall } = require('./balls');
const { getLeaderboard } = require('./predictions');
const { addCommentary } = require('./commentary');

const INTERVAL_MS = 2000;
const KEEP_BALLS = 1800; // about 1 hour of history

// The demo match never ends, so delete balls older than the last KEEP_BALLS.
function pruneOldBalls(matchId, lastSeq) {
  if (lastSeq % 50 !== 0) return;
  pool
    .query('DELETE FROM balls WHERE match_id=$1 AND seq <= $2', [matchId, lastSeq - KEEP_BALLS])
    .catch((e) => console.error('prune failed:', e.message));
}

// Save the ball first, then send it to everyone, then add commentary.
async function playNext(matchId, options) {
  const added = await addNextBall(matchId, options);

  for (const ball of await matchData.refresh(matchId)) {
    hub.broadcast(matchId, { type: 'ball', ...ball });
  }
  hub.broadcast(matchId, { type: 'score', ...matchData.summary(matchData.get(matchId)) });

  if (!added) return null;
  if (added.overEnded) {
    hub.broadcast(matchId, { type: 'leaderboard', leaderboard: await getLeaderboard(matchId) });
  }
  addCommentary(added.ball); // not awaited, so it can never delay a ball
  pruneOldBalls(matchId, added.ball.seq);
  return added.ball;
}

// One at a time, so the timer and the admin button cannot overlap.
let queue = Promise.resolve();
function emitNext(matchId, options) {
  const result = queue.then(() => playNext(matchId, options));
  queue = result.catch(() => {});
  return result;
}

let running = false;
function start(matchId) {
  if (running) return;
  running = true;
  const loop = async () => {
    if (!running) return;
    const startedAt = Date.now();
    try {
      await emitNext(matchId);
    } catch (e) {
      console.error('simulator error:', e.message);
    }
    // Subtract the time we used, so balls stay 2 seconds apart.
    setTimeout(loop, Math.max(0, INTERVAL_MS - (Date.now() - startedAt)));
  };
  loop();
}

function stop() {
  running = false;
}

module.exports = { start, stop, emitNext };
