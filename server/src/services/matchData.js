// Keeps the current game of each match in memory, so scoreboards and
// questions don't reload every ball from the database each time.
const pool = require('../db');
const { newInnings, battingTeam, bowlingTeam, currentBowler, nextOpenOver, TEAMS } = require('./cricket');
const { computeScoreboard, oversText, runRate } = require('./scoreboard');

const cache = new Map(); // matchId -> { match, balls }

// Reads the match and any balls we haven't seen. Returns only the new balls.
async function refresh(matchId) {
  const seen = cache.get(matchId);
  const { rows: [match] } = await pool.query('SELECT * FROM matches WHERE id = $1', [matchId]);
  if (!match) return [];
  const { rows: newBalls } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq',
    [matchId, seen ? seen.lastSeq : 0]
  );
  match.state ||= newInnings(1, 1);
  const game = match.state.game;
  const balls = [...(seen ? seen.balls : []), ...newBalls].filter((b) => b.game === game);
  const lastSeq = newBalls.length ? newBalls.at(-1).seq : seen ? seen.lastSeq : 0;
  cache.set(matchId, { match, balls, lastSeq });
  return newBalls;
}

async function loadAll() {
  const { rows } = await pool.query('SELECT id FROM matches ORDER BY id');
  for (const { id } of rows) await refresh(id);
}

const get = (matchId) => cache.get(matchId);
const all = () => [...cache.values()];

// The live score, sent to browsers after every ball.
function summary({ match, lastSeq }) {
  const s = match.state;
  const batters = TEAMS[battingTeam(s)];
  return {
    game: s.game,
    innings: s.innings,
    battingTeam: battingTeam(s),
    bowlingTeam: bowlingTeam(s),
    runs: s.runs,
    wickets: s.wickets,
    overs: oversText(s.legalBalls),
    runRate: runRate(s.runs, s.legalBalls),
    target: s.target,
    striker: batters[s.striker],
    nonStriker: batters[s.nonStriker],
    bowler: currentBowler(s),
    nextPrediction: nextOpenOver(s),
    lastResult: s.lastResult,
    lastSeq,
  };
}

function toPublic(data) {
  const { match, balls, lastSeq } = data;
  return {
    id: match.id, title: match.title, teamA: match.team_a, teamB: match.team_b,
    status: match.status, lastSeq, score: summary(data), scoreboard: computeScoreboard(balls),
  };
}

module.exports = { refresh, loadAll, get, all, summary, toPublic };
