const { computeScoreboard, computeScorecard } = require('./scoreboard');

const ball = (o) => ({
  innings: 1, runs_bat: 0, extras: 0, is_wicket: false, is_legal: true, ...o,
});

test('wides do not count as legal balls', () => {
  const r = computeScoreboard([ball({ runs_bat: 4 }), ball({ extras: 1, is_legal: false })]);
  expect(r[0].runs).toBe(5);
  expect(r[0].overs).toBe('0.1');
});

test('6 legal balls = 1.0 over, run rate correct', () => {
  const r = computeScoreboard(Array.from({ length: 6 }, () => ball({ runs_bat: 2 })));
  expect(r[0].overs).toBe('1.0');
  expect(r[0].runRate).toBe(12);
});

test('wickets are counted', () => {
  expect(computeScoreboard([ball({ is_wicket: true })])[0].wickets).toBe(1);
});

test('no balls gives zero run rate, not NaN', () => {
  expect(computeScoreboard([])).toEqual([]);
});

test('scorecard: a wide is not a ball faced, and counts against the bowler', () => {
  const [card] = computeScorecard([
    ball({ batter: 'Kohli', bowler: 'Starc', runs_bat: 4 }),
    ball({ batter: 'Kohli', bowler: 'Starc', extras: 1, extra_type: 'wide', is_legal: false }),
    ball({ batter: 'Kohli', bowler: 'Starc', is_wicket: true }),
  ]);
  expect(card.batters[0]).toEqual({ name: 'Kohli', runs: 4, balls: 2, fours: 1, sixes: 0, out: true });
  expect(card.bowlers[0]).toEqual({ name: 'Starc', runs: 5, wickets: 1, overs: '0.2' });
});
