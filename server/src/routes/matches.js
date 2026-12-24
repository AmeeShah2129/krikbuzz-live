const router = require('express').Router();
const pool = require('../db');
const hub = require('../hub');
const matchData = require('../services/matchData');
const predictions = require('../services/predictions');
const { requireAuth, requireRole } = require('../middleware/auth');
const { computeScoreboard, computeScorecard } = require('../services/scoreboard');
const { emitNext } = require('../services/simulator');
const { createLimiter } = require('../services/rateLimit');
const { isAbusive } = require('../services/moderation');
const { answerQuestion } = require('../services/ask');

const chatLimit = createLimiter(5, 10 * 1000); // 5 messages in 10 seconds per user
const askLimit = createLimiter(30, 60 * 1000); // 30 questions a minute per visitor

function limited(res, waitSeconds) {
  if (!waitSeconds) return false;
  res.set('Retry-After', String(waitSeconds));
  res.status(429).json({ error: `Too many requests. Try again in ${waitSeconds} seconds.` });
  return true;
}

// Runs for every route with :id, so an unknown match is always a 404.
router.param('id', (req, res, next, id) => {
  req.match = matchData.get(id);
  if (!req.match) return res.status(404).json({ error: 'Match not found' });
  next();
});

// ---- Live match ----

router.get('/', (req, res) => {
  res.json({ matches: matchData.all().map(matchData.toPublic) });
});

router.get('/:id/balls', async (req, res) => {
  const since = parseInt(req.query.since, 10) || 0;
  const { rows } = await pool.query(
    'SELECT * FROM balls WHERE match_id=$1 AND seq > $2 ORDER BY seq ASC',
    [req.params.id, since]
  );
  res.json({ balls: rows });
});

router.get('/:id/scoreboard', (req, res) => {
  const { balls } = req.match;
  res.json({ scoreboard: computeScoreboard(balls), scorecard: computeScorecard(balls) });
});

router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
  res.json({ ball: await emitNext(req.params.id, { force: true }) });
});

// ---- Predictions ----

router.post('/:id/predictions', requireAuth, async (req, res) => {
  const pick = req.body || {};
  const problem = predictions.validate(pick);
  if (problem) return res.status(400).json({ error: problem });
  const { prediction, error } = await predictions.placePrediction(req.params.id, req.user.id, pick);
  if (error) return res.status(409).json({ error });
  res.status(201).json({ prediction });
});

router.get('/:id/predictions', requireAuth, async (req, res) => {
  res.json({ predictions: await predictions.getMyPredictions(req.params.id, req.user.id) });
});

router.get('/:id/leaderboard', async (req, res) => {
  res.json({ leaderboard: await predictions.getLeaderboard(req.params.id) });
});

// ---- Chat ----

const CHAT_COLUMNS = 'c.id, c.user_id AS "userId", u.name, c.text, c.created_at AS "createdAt"';

router.get('/:id/chat', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${CHAT_COLUMNS} FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`,
    [req.params.id]
  );
  res.json({ messages: rows.reverse() });
});

router.post('/:id/chat', requireAuth, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 300) return res.status(400).json({ error: 'Write a message of 1 to 300 characters' });
  // Blocked messages count too, so nobody can keep testing the filter.
  if (limited(res, chatLimit(req.user.id))) return;
  if (await isAbusive(text)) return res.status(422).json({ error: 'Message blocked. Please keep the chat friendly.' });

  // Save first, then send, the same order as balls.
  const { rows: [message] } = await pool.query(
    `WITH c AS (INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1,$2,$3) RETURNING *)
     SELECT ${CHAT_COLUMNS} FROM c JOIN users u ON u.id = c.user_id`,
    [req.params.id, req.user.id, text]
  );
  hub.broadcast(req.params.id, { type: 'chat', message });
  res.status(201).json({ message });
});

// ---- Ask the match ----

router.post('/:id/ask', async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 300) return res.status(400).json({ error: 'Write a question of 1 to 300 characters' });
  if (limited(res, askLimit(req.ip))) return;
  res.json(await answerQuestion(req.match, question));
});

module.exports = router;
