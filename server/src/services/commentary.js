const pool = require('../db');
const hub = require('../hub');
const { TEAMS } = require('./cricket');
const { askLLM, isEnabled } = require('./llm');

// The free AI plan allows about 500 calls a day and we bowl 43,200 balls a day.
// Chat checks and questions share that limit, so commentary gets only part of it.
// So AI writes the big moments while someone is watching; templates do the rest.
const DAILY_LIMIT = 200;
const MIN_GAP_MS = 15000;

const PLAYERS = Object.values(TEAMS).flat();

const TEMPLATES = {
  wicket: ['{bowler} strikes! {batter} is out.', 'Gone! {batter} falls to {bowler}.', 'Big wicket: {bowler} removes {batter}.'],
  wide: ['{bowler} strays wide. One extra.', 'Wide from {bowler}, a free run.'],
  noball: ['{bowler} oversteps. No-ball, one extra.', 'No-ball from {bowler}.'],
  0: ['{bowler} to {batter}, no run.', 'Dot ball. {batter} cannot get {bowler} away.', '{batter} defends against {bowler}.'],
  1: ['{batter} takes a single off {bowler}.', 'Just the one for {batter}.', '{batter} rotates the strike.'],
  2: ['{batter} comes back for two off {bowler}.', 'Good running, two to {batter}.'],
  3: ['{batter} runs three off {bowler}.'],
  4: ['FOUR! {batter} finds the boundary off {bowler}.', '{batter} hits {bowler} for four.'],
  6: ['SIX! {batter} launches {bowler} over the rope.', '{batter} hits {bowler} for a huge six.'],
};

const eventOf = (ball) => (ball.is_wicket ? 'wicket' : ball.extra_type || ball.runs_bat);

function templateLine(ball) {
  const lines = TEMPLATES[eventOf(ball)];
  return lines[ball.seq % lines.length].replace('{batter}', ball.batter).replace('{bowler}', ball.bowler);
}

// Rejects an AI line that says anything this ball's data doesn't.
function isGrounded(line, ball) {
  if (!line || line.length < 10 || line.length > 200) return false;
  const allowedNumbers = [ball.runs_bat, ball.extras, ball.over_no, ball.ball_in_over].map(String);
  if ((line.match(/\d+/g) || []).some((n) => !allowedNumbers.includes(n))) return false;

  const mentions = (name) => new RegExp(`\\b${name}\\b`, 'i').test(line);
  if (!mentions(ball.batter) && !mentions(ball.bowler)) return false;
  if (PLAYERS.some((p) => p !== ball.batter && p !== ball.bowler && mentions(p))) return false;

  if (/\b(six|sixer|maximum)\b/i.test(line) && ball.runs_bat !== 6) return false;
  if (/\bfour\b/i.test(line) && ball.runs_bat !== 4) return false;
  if (/\b(wicket|dismissed|departs)\b/i.test(line) && !ball.is_wicket) return false;
  if (/\b(fifty|half-century|century|hundred|hat-?trick|record|km\/?h|mph|met(er|re)s?)\b/i.test(line)) return false;
  return true;
}

const PROMPT = `Write one lively cricket commentary line, 20 words at most, about the ball in the JSON.
Use only facts in the JSON. Never add scores, milestones, speeds, distances, fielders, shot types or how a batter got out.
Reply with the line only.`;

let usedToday = 0;
let day = '';
let lastCallAt = 0;

function mayUseAI(ball) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; usedToday = 0; }
  const isBigMoment = ball.is_wicket || ball.runs_bat >= 4;
  return isEnabled() && isBigMoment && hub.viewerCount(ball.match_id) > 0
    && usedToday < DAILY_LIMIT && Date.now() - lastCallAt > MIN_GAP_MS;
}

async function aiLine(ball) {
  usedToday += 1;
  lastCallAt = Date.now();
  const facts = {
    batter: ball.batter, bowler: ball.bowler, over: ball.over_no, ball: ball.ball_in_over,
    runs: ball.runs_bat, wicket: ball.is_wicket,
  };
  const line = await askLLM('commentary', PROMPT, JSON.stringify(facts), { timeoutMs: 4000 });
  return isGrounded(line, ball) ? line : null;
}

// Runs after the ball was sent. Any problem here never affects the live feed.
async function addCommentary(ball) {
  try {
    const fromAI = mayUseAI(ball) ? await aiLine(ball) : null;
    const text = fromAI || templateLine(ball);
    await pool.query('UPDATE balls SET commentary = $2 WHERE id = $1', [ball.id, text]);
    hub.broadcast(ball.match_id, { type: 'commentary', seq: ball.seq, text, source: fromAI ? 'ai' : 'template' });
  } catch (e) {
    console.error('commentary failed:', e.message);
  }
}

module.exports = { addCommentary, templateLine, isGrounded };
