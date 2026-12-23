const pool = require('../db');

async function addBall(matchId, b) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: m } = await client.query(
      'UPDATE matches SET last_seq = last_seq + 1 WHERE id=$1 RETURNING last_seq',
      [matchId]
    );
    if (!m[0]) throw new Error('Match not found');
    const { rows } = await client.query(
      `INSERT INTO balls (match_id, seq, innings, over_no, ball_in_over, batter, bowler,
        runs_bat, extras, extra_type, is_wicket, is_legal)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [matchId, m[0].last_seq, b.innings, b.over_no, b.ball_in_over, b.batter, b.bowler,
       b.runs_bat || 0, b.extras || 0, b.extra_type || null, !!b.is_wicket, b.is_legal !== false]
    );
    await client.query('COMMIT');
    return rows[0];
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { addBall };