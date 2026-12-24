// Works out every score from the stored balls. Pure functions, no database.

const oversText = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
const runRate = (runs, legalBalls) => (legalBalls ? +(runs / (legalBalls / 6)).toFixed(2) : 0);

// One summary per innings. Wides and no-balls add runs but are not legal balls.
function computeScoreboard(balls) {
  const byInnings = {};
  for (const b of balls) {
    const s = (byInnings[b.innings] ||= { innings: b.innings, runs: 0, wickets: 0, legalBalls: 0 });
    s.runs += b.runs_bat + b.extras;
    if (b.is_wicket) s.wickets += 1;
    if (b.is_legal) s.legalBalls += 1;
  }
  return Object.values(byInnings).map((s) => ({
    innings: s.innings,
    runs: s.runs,
    wickets: s.wickets,
    overs: oversText(s.legalBalls),
    legalBalls: s.legalBalls,
    runRate: runRate(s.runs, s.legalBalls),
  }));
}

// Batting and bowling figures, one entry per innings.
function computeScorecard(balls) {
  const byInnings = {};
  for (const b of balls) {
    const card = (byInnings[b.innings] ||= { innings: b.innings, batters: {}, bowlers: {} });
    const bat = (card.batters[b.batter] ||= { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false });
    const bowl = (card.bowlers[b.bowler] ||= { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0 });
    bat.runs += b.runs_bat;
    if (b.extra_type !== 'wide') bat.balls += 1;
    if (b.runs_bat === 4) bat.fours += 1;
    if (b.runs_bat === 6) bat.sixes += 1;
    if (b.is_wicket) bat.out = true;
    bowl.runs += b.runs_bat + b.extras;
    if (b.is_legal) bowl.legalBalls += 1;
    if (b.is_wicket) bowl.wickets += 1;
  }
  return Object.values(byInnings).map((card) => ({
    innings: card.innings,
    batters: Object.values(card.batters),
    bowlers: Object.values(card.bowlers).map(({ legalBalls, ...b }) => ({ ...b, overs: oversText(legalBalls) })),
  }));
}

module.exports = { computeScoreboard, computeScorecard, oversText, runRate };
