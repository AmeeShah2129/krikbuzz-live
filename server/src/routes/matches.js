const router = require('express').Router();
const pool = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { computeScoreboard } = require('../services/scoreboard');

router.get('/', async (req, res) => {
  try {
    const { rows: matches } = await pool.query('SELECT * FROM matches ORDER BY id');
    const out = [];
    for (const m of matches) {
      const { rows: balls } = await pool.query('SELECT * FROM balls WHERE match_id=$1', [m.id]);
      out.push({
        id: m.id, title: m.title, teamA: m.team_a, teamB: m.team_b,
        status: m.status, lastSeq: m.last_seq, scoreboard: computeScoreboard(balls),
      });
    }
    res.json({ matches: out });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/:id/balls', async (req, res) => {
  try {
    const since = parseInt(req.query.since, 10) || 0;
    const { rows } = await pool.query(
      'SELECT * FROM balls WHERE match_id=$1 AND seq > $2 ORDER BY seq ASC',
      [req.params.id, since]
    );
    res.json({ balls: rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/:id/scoreboard', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM balls WHERE match_id=$1', [req.params.id]);
    res.json({ scoreboard: computeScoreboard(rows) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/:id/simulate', requireAuth, requireRole('admin'), (req, res) => {
  res.json({ message: 'Simulator trigger comes on Day 2' });
});

module.exports = router;