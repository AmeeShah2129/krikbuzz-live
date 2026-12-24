const pool = require('../db');
const { MAX_OVERS, newInnings, overHasStarted } = require('./cricket');

const BUCKETS = ['0-5', '6-10', '11+'];

const bucketFor = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

// 10 points for the right bucket, 3 for the one next to it, otherwise 0.
function pointsFor(bucket, runs) {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketFor(runs)));
  return [10, 3, 0][distance];
}

function validate({ innings, over, bucket }) {
  if (innings !== 1 && innings !== 2) return 'innings must be 1 or 2';
  if (!Number.isInteger(over) || over < 1 || over > MAX_OVERS) return `over must be a whole number from 1 to ${MAX_OVERS}`;
  if (!BUCKETS.includes(bucket)) return 'bucket must be 0-5, 6-10 or 11+';
  return null;
}

// Returns { prediction } or { error }. The row lock (FOR SHARE) makes the next
// ball wait, so an over cannot start between our check and our insert.
async function placePrediction(matchId, userId, { innings, over, bucket }) {
  const client = await pool.connect();
  let failed = false;
  try {
    await client.query('BEGIN');
    const { rows: [match] } = await client.query('SELECT state FROM matches WHERE id = $1 FOR SHARE', [matchId]);
    const state = match.state || newInnings(1, 1);
    if (overHasStarted(state, innings, over)) {
      await client.query('ROLLBACK');
      return { error: 'Predictions for this over are locked' };
    }
    const { rows: [p] } = await client.query(
      `INSERT INTO predictions (match_id, user_id, game, innings, over_no, bucket)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (match_id, user_id, game, innings, over_no) DO NOTHING RETURNING *`,
      [matchId, userId, state.game, innings, over, bucket]
    );
    await client.query('COMMIT');
    return p ? { prediction: toPublic(p) } : { error: 'You already predicted this over' };
  } catch (e) {
    failed = true;
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release(failed);
  }
}

// Runs inside the transaction that saved the last ball of the over.
// Only 'open' rows change, so running it twice cannot give points twice.
function scoreOver(client, matchId, ball, runs) {
  return client.query(
    `UPDATE predictions SET status = 'scored', over_runs = $5,
       points = CASE bucket WHEN '0-5' THEN $6::int WHEN '6-10' THEN $7::int ELSE $8::int END
     WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4 AND status = 'open'`,
    [matchId, ball.game, ball.innings, ball.over_no, runs, ...BUCKETS.map((b) => pointsFor(b, runs))]
  );
}

// An innings can end early, so some predicted overs are never bowled.
function voidUnplayedOvers(client, matchId, ball) {
  return client.query(
    `UPDATE predictions SET status = 'void'
     WHERE match_id = $1 AND game = $2 AND innings = $3 AND status = 'open'`,
    [matchId, ball.game, ball.innings]
  );
}

async function getLeaderboard(matchId) {
  const { rows } = await pool.query(
    `SELECT u.id AS "userId", u.name, SUM(p.points)::int AS points,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS correct,
            COUNT(*) FILTER (WHERE p.status = 'scored')::int AS played
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id
     ORDER BY points DESC, correct DESC, u.id
     LIMIT 100`,
    [matchId]
  );
  return rows.map((row, i) => ({ rank: i + 1, ...row }));
}

async function getMyPredictions(matchId, userId) {
  const { rows } = await pool.query(
    'SELECT * FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 10',
    [matchId, userId]
  );
  return rows.map(toPublic);
}

const toPublic = (p) => ({
  id: p.id, game: p.game, innings: p.innings, over: p.over_no, bucket: p.bucket,
  status: p.status, overRuns: p.over_runs, points: p.points,
});

module.exports = {
  bucketFor, pointsFor, validate, placePrediction, scoreOver, voidUnplayedOvers,
  getLeaderboard, getMyPredictions,
};
