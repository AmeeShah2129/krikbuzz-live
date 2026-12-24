const pool = require('../db');
const hub = require('../hub');
const { TEAMS } = require('./cricket');
const { askLLM, isEnabled } = require('./llm');

// We bowl 43,200 balls a day but the free AI plan allows about 500 calls.
// So every ball gets an AI-written line in one of two ways:
//   1. Every hour, one call writes a set of lines for each kind of ball. Our code
//      picks one that fits the ball and fills in the names.
//   2. Big moments get their own call while someone is watching.
// If AI is off or its line fails the checks, the built-in lines below are used.
const DAILY_LIMIT = 200;
const MIN_GAP_MS = 15000;
const REFRESH_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

const PLAYERS = Object.values(TEAMS).flat();

const BUILT_IN = {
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

const kindOf = (ball) => (ball.is_wicket ? 'wicket' : ball.extra_type || ball.runs_bat);
const fill = (line, ball) => line.replaceAll('{batter}', ball.batter).replaceAll('{bowler}', ball.bowler);
const pick = (lines, ball) => fill(lines[ball.seq % lines.length], ball);
const builtInLine = (ball) => pick(BUILT_IN[kindOf(ball)], ball);

// ---- Checks: does the line say only what this ball's data says? ----

// Words that are only true for some balls.
const CLAIMS = [
  [/\b(six|sixer|maximum)\b/i, (b) => b.runs_bat === 6],
  [/\bfour\b/i, (b) => b.runs_bat === 4],
  [/\bboundary\b/i, (b) => b.runs_bat >= 4],
  [/\bthree\b/i, (b) => b.runs_bat === 3],
  [/\b(two|couple|brace)\b/i, (b) => b.runs_bat === 2],
  [/\bsingle\b/i, (b) => b.runs_bat === 1],
  [/\bdot\b/i, (b) => b.runs_bat === 0 && !b.extra_type],
  [/\b(wicket|dismissed|departs)\b/i, (b) => b.is_wicket],
  [/\bwide\b/i, (b) => b.extra_type === 'wide'],
  [/\bno-?ball\b/i, (b) => b.extra_type === 'noball'],
];

// One ball's data can never prove these: milestones, counts and history,
// how a batter got out, or where the ball went.
const NEVER = [
  /\b(fifty|half-century|century|hundred|hat-?trick|record|duck|without scoring|again|another|back-to-back|consecutive|km\/?h|mph|met(er|re)s?)\b/i,
  /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\w+(teen|tie)th|opening|final|last)\b/i,
  /\b(bowled|caught|catch|lbw|stumped|stumps|run out|edge[ds]?|nick(s|ed)?|taken|trap(s|ped)?|in front|plumb|timber|castled)\b/i,
  /\b((leg|off) side|outside (off|leg)|down leg|infield|outfield|slips?|covers?|point|mid-?(on|off|wicket)|(fine|square) leg|long-?(on|off))\b/i,
];

function isGrounded(line, ball) {
  if (typeof line !== 'string' || line.length < 10 || line.length > 200) return false;
  if ((line.match(/\d+/g) || []).some((n) => n !== String(ball.runs_bat))) return false;
  const mentions = (name) => new RegExp(`\\b${name}\\b`, 'i').test(line);
  if (!mentions(ball.batter) && !mentions(ball.bowler)) return false;
  if (PLAYERS.some((p) => p !== ball.batter && p !== ball.bowler && mentions(p))) return false;
  if (NEVER.some((pattern) => pattern.test(line))) return false;
  return CLAIMS.every(([pattern, isTrue]) => !pattern.test(line) || isTrue(ball));
}

// ---- 1. A fresh set of AI lines every hour ----

const LINES_PROMPT = `Write live cricket commentary lines, 14 words at most each, lively and all different.
Reply with JSON only. Keys: wicket, wide, noball, 0, 1, 2, 3, 4, 6 (a number means runs off the bat). Each value is a list of 12 lines.
Use {batter} and {bowler} for the names, for example "{batter} works {bowler} away for a single."
Never mention scores, milestones, over or ball numbers, speeds, distances, fielders, field positions, where the ball went, earlier balls, edges or how a batter got out.`;

let aiLines = {};
let nextRefresh = 0;

// Keeps only the lines that pass the same checks as any other AI line.
function checkLines(reply) {
  const good = {};
  for (const kind of Object.keys(BUILT_IN)) {
    const sample = {
      batter: 'Kohli', bowler: 'Starc', runs_bat: Number(kind) || 0,
      is_wicket: kind === 'wicket', extra_type: ['wide', 'noball'].includes(kind) ? kind : null,
    };
    const lines = Array.isArray(reply?.[kind]) ? reply[kind] : [];
    const passed = lines.filter((line) => typeof line === 'string' && isGrounded(fill(line, sample), sample));
    if (passed.length) good[kind] = passed;
  }
  return good;
}

async function refreshLines() {
  nextRefresh = Date.now() + RETRY_MS;
  const reply = await askLLM('commentary lines', LINES_PROMPT, 'Write the lines.', { json: true, timeoutMs: 30000, maxTokens: 4000 });
  const good = checkLines(reply);
  if (!Object.keys(good).length) return;
  aiLines = { ...aiLines, ...good };
  nextRefresh = Date.now() + REFRESH_MS;
  console.log('New AI commentary lines:', Object.values(good).flat().length);
}

// ---- 2. A line written for one big moment ----

const BALL_PROMPT = `Write one lively cricket commentary line, 20 words at most, about the ball in the JSON.
Use only facts in the JSON. Never add scores, milestones, over or ball numbers, speeds, distances, fielders, shot types or how a batter got out.
Reply with the line only.`;

let usedToday = 0;
let day = '';
let lastCallAt = 0;

function deservesOwnCall(ball) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; usedToday = 0; }
  const isBigMoment = ball.is_wicket || ball.runs_bat >= 4;
  return isBigMoment && hub.viewerCount(ball.match_id) > 0
    && usedToday < DAILY_LIMIT && Date.now() - lastCallAt > MIN_GAP_MS;
}

async function lineForBall(ball) {
  usedToday += 1;
  lastCallAt = Date.now();
  const facts = { batter: ball.batter, bowler: ball.bowler, runs: ball.runs_bat, wicket: ball.is_wicket };
  const line = await askLLM('commentary', BALL_PROMPT, JSON.stringify(facts), { timeoutMs: 4000 });
  return isGrounded(line, ball) ? line : null;
}

async function chooseLine(ball) {
  if (isEnabled()) {
    if (Date.now() > nextRefresh) refreshLines(); // not awaited
    const own = deservesOwnCall(ball) ? await lineForBall(ball) : null;
    if (own) return { text: own, source: 'ai' };
    const lines = aiLines[kindOf(ball)];
    if (lines) return { text: pick(lines, ball), source: 'ai-set' };
  }
  return { text: builtInLine(ball), source: 'built-in' };
}

// Runs after the ball was sent. Any problem here never affects the live feed.
async function addCommentary(ball) {
  try {
    const { text, source } = await chooseLine(ball);
    await pool.query('UPDATE balls SET commentary = $2 WHERE id = $1', [ball.id, text]);
    hub.broadcast(ball.match_id, { type: 'commentary', seq: ball.seq, text, source });
  } catch (e) {
    console.error('commentary failed:', e.message);
  }
}

module.exports = { addCommentary, builtInLine, isGrounded, checkLines };
