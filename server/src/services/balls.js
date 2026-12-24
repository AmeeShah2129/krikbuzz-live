const pool = require('../db');
const { newInnings, playBall, randomOutcome } = require('./cricket');
const { scoreOver, voidUnplayedOvers } = require('./predictions');

// Adds the next ball in one transaction: the ball, the match state and any
// prediction points are all saved, or none of them are.
// Returns null if another server added a ball a moment ago.
async function addNextBall(matchId, { force = false, outcome } = {}) {
  const client = await pool.connect();
  let failed = false;
  try {
    await client.query('BEGIN');
    // FOR UPDATE makes other writers wait, so seq can never repeat or skip.
    const { rows: [match] } = await client.query(
      `SELECT last_seq, state, last_ball_at > now() - interval '1.2 seconds' AS too_soon
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );
    if (!match) throw new Error('Match not found');
    if (match.too_soon && !force) {
      await client.query('ROLLBACK');
      return null;
    }

    const before = match.state || newInnings(1, 1);
    const { ball: b, state, overEnded, inningsEnded } = playBall(before, outcome || randomOutcome());

    const { rows: [ball] } = await client.query(
      `INSERT INTO balls (match_id, seq, game, innings, over_no, ball_in_over, batter, bowler,
         runs_bat, extras, extra_type, is_wicket, is_legal)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [matchId, match.last_seq + 1, b.game, b.innings, b.over_no, b.ball_in_over, b.batter, b.bowler,
        b.runs_bat, b.extras, b.extra_type, b.is_wicket, b.is_legal]
    );
    await client.query(
      'UPDATE matches SET last_seq = $2, state = $3, last_ball_at = now() WHERE id = $1',
      [matchId, ball.seq, state]
    );

    if (overEnded) await scoreOver(client, matchId, b, overEnded.runs);
    if (inningsEnded) await voidUnplayedOvers(client, matchId, b);

    await client.query('COMMIT');
    return { ball, overEnded, inningsEnded };
  } catch (e) {
    failed = true;
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release(failed); // true throws the connection away instead of reusing it
  }
}

module.exports = { addNextBall };
