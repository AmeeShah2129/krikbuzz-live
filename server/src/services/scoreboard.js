function computeScoreboard(balls) {
  const byInnings = {};
  for (const b of balls) {
    const s = (byInnings[b.innings] ||= {
      innings: b.innings, runs: 0, wickets: 0, legalBalls: 0,
    });
    s.runs += b.runs_bat + b.extras;
    if (b.is_wicket) s.wickets += 1;
    if (b.is_legal) s.legalBalls += 1;
  }
  return Object.values(byInnings).map((s) => ({
    innings: s.innings,
    runs: s.runs,
    wickets: s.wickets,
    overs: `${Math.floor(s.legalBalls / 6)}.${s.legalBalls % 6}`,
    legalBalls: s.legalBalls,
    runRate: s.legalBalls ? +(s.runs / (s.legalBalls / 6)).toFixed(2) : 0,
  }));
}

module.exports = { computeScoreboard };