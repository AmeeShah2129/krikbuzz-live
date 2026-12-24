// The rules of the simulated match. Pure functions: no database, no network.

const MAX_OVERS = 20;

const TEAMS = {
  India: ['Rohit', 'Gill', 'Kohli', 'Iyer', 'Pant', 'Hardik', 'Jadeja', 'Ashwin', 'Shami', 'Bumrah', 'Siraj'],
  Australia: ['Head', 'Marsh', 'Smith', 'Labuschagne', 'Inglis', 'Green', 'Maxwell', 'Cummins', 'Starc', 'Zampa', 'Hazlewood'],
};

// w = how likely the outcome is, out of 100.
const OUTCOMES = [
  { w: 35, runs: 0 }, { w: 27, runs: 1 }, { w: 8, runs: 2 }, { w: 1, runs: 3 },
  { w: 11, runs: 4 }, { w: 5, runs: 6 }, { w: 5, wicket: true },
  { w: 5, extra: 'wide' }, { w: 3, extra: 'noball' },
];

function randomOutcome(random = Math.random) {
  let r = random() * OUTCOMES.reduce((sum, o) => sum + o.w, 0);
  return OUTCOMES.find((o) => (r -= o.w) < 0) || OUTCOMES[0];
}

function newInnings(game, innings, target = null, lastResult = null) {
  return {
    game, innings, target, lastResult,
    runs: 0, wickets: 0, legalBalls: 0,
    overRuns: 0, overBalls: 0, // the over in progress, extras included
    striker: 0, nonStriker: 1, nextBatter: 2, // positions in the batting order
  };
}

const battingTeam = (state) => (state.innings === 1 ? 'India' : 'Australia');
const bowlingTeam = (state) => (state.innings === 1 ? 'Australia' : 'India');
const currentOver = (state) => Math.floor(state.legalBalls / 6) + 1;

// The last five players bowl, one over each in turn.
function currentBowler(state) {
  const bowlers = TEAMS[bowlingTeam(state)].slice(-5);
  return bowlers[(currentOver(state) - 1) % bowlers.length];
}

// Plays one ball. Returns the ball, the state after it, and what ended with it.
function playBall(before, outcome) {
  const s = { ...before };
  const batters = TEAMS[battingTeam(s)];
  const isLegal = !outcome.extra;
  const ball = {
    game: s.game,
    innings: s.innings,
    over_no: currentOver(s),
    ball_in_over: (s.legalBalls % 6) + 1,
    batter: batters[s.striker],
    bowler: currentBowler(s),
    runs_bat: outcome.runs || 0,
    extras: isLegal ? 0 : 1,
    extra_type: outcome.extra || null,
    is_wicket: !!outcome.wicket,
    is_legal: isLegal,
  };

  s.runs += ball.runs_bat + ball.extras;
  s.overRuns += ball.runs_bat + ball.extras;
  s.overBalls += 1;
  if (isLegal) s.legalBalls += 1;
  if (ball.is_wicket) {
    s.wickets += 1;
    s.striker = s.nextBatter;
    s.nextBatter += 1;
  }

  const overDone = isLegal && s.legalBalls % 6 === 0;
  const oddRuns = ball.runs_bat % 2 === 1;
  // Batters swap ends on odd runs and again when the over ends.
  if (oddRuns !== overDone) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];

  const inningsEnded =
    s.legalBalls >= MAX_OVERS * 6 || s.wickets >= 10 || (s.target !== null && s.runs >= s.target);

  const overEnded = overDone || inningsEnded ? { over: ball.over_no, runs: s.overRuns } : null;
  if (overEnded) {
    s.overRuns = 0;
    s.overBalls = 0;
  }
  return { ball, overEnded, inningsEnded, state: inningsEnded ? nextInnings(s) : s };
}

function nextInnings(s) {
  if (s.innings === 1) return newInnings(s.game, 2, s.runs + 1, s.lastResult);
  let result = 'Match tied';
  if (s.runs >= s.target) result = `Australia won by ${10 - s.wickets} wicket${s.wickets === 9 ? '' : 's'}`;
  else if (s.runs < s.target - 1) {
    const margin = s.target - 1 - s.runs;
    result = `India won by ${margin} run${margin === 1 ? '' : 's'}`;
  }
  return newInnings(s.game + 1, 1, null, result);
}

// Has the first ball of this over been bowled? Extras count, so a wide locks the over.
function overHasStarted(state, innings, over) {
  if (innings !== state.innings) return innings < state.innings;
  if (over !== currentOver(state)) return over < currentOver(state);
  return state.overBalls > 0;
}

// The next over that fans can still predict, or null if the match is in its last over.
function nextOpenOver(state) {
  const over = state.overBalls > 0 ? currentOver(state) + 1 : currentOver(state);
  if (over <= MAX_OVERS) return { innings: state.innings, over };
  return state.innings === 1 ? { innings: 2, over: 1 } : null;
}

module.exports = {
  MAX_OVERS, TEAMS, randomOutcome, newInnings, battingTeam, bowlingTeam,
  currentBowler, playBall, overHasStarted, nextOpenOver,
};
