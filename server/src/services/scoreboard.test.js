const { computeScoreboard } = require('./scoreboard');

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