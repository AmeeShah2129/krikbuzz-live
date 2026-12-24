const { newInnings, playBall, overHasStarted, nextOpenOver, randomOutcome } = require('./cricket');

const playAll = (state, outcomes) =>
  outcomes.reduce((result, o) => playBall(result.state, o), { state });
const dots = (n) => Array(n).fill({ runs: 0 });

test('a wide adds a run but does not use up a ball', () => {
  const { ball, state } = playBall(newInnings(1, 1), { extra: 'wide' });
  expect(ball.is_legal).toBe(false);
  expect(state).toMatchObject({ runs: 1, legalBalls: 0, overBalls: 1 });
});

test('batters swap ends on a single, and again at the end of the over', () => {
  expect(playBall(newInnings(1, 1), { runs: 1 }).state.striker).toBe(1);
  expect(playAll(newInnings(1, 1), dots(6)).state.striker).toBe(1);
  expect(playAll(newInnings(1, 1), [...dots(5), { runs: 1 }]).state.striker).toBe(0);
});

test('a wicket brings in the next batter', () => {
  const { state } = playBall(newInnings(1, 1), { wicket: true });
  expect(state).toMatchObject({ wickets: 1, striker: 2, nextBatter: 3 });
});

test('an over ends after 6 legal balls and counts extras in its runs', () => {
  const { overEnded, state } = playAll(newInnings(1, 1), [{ extra: 'wide' }, { runs: 4 }, ...dots(5)]);
  expect(overEnded).toEqual({ over: 1, runs: 5 });
  expect(state.overBalls).toBe(0);
});

test('10 wickets end the innings and set the target', () => {
  const { inningsEnded, state } = playAll({ ...newInnings(1, 1), runs: 80 }, Array(10).fill({ wicket: true }));
  expect(inningsEnded).toBe(true);
  expect(state).toMatchObject({ game: 1, innings: 2, target: 81, runs: 0 });
});

test('reaching the target ends the match and starts the next one', () => {
  const chase = { ...newInnings(1, 2, 100), runs: 98, wickets: 4 };
  const { inningsEnded, state } = playBall(chase, { runs: 4 });
  expect(inningsEnded).toBe(true);
  expect(state).toMatchObject({ game: 2, innings: 1, lastResult: 'Australia won by 6 wickets' });
});

test('the first ball of an over locks it, even a wide', () => {
  const start = newInnings(1, 1);
  expect(overHasStarted(start, 1, 1)).toBe(false);
  const { state } = playBall(start, { extra: 'wide' });
  expect(overHasStarted(state, 1, 1)).toBe(true);
  expect(overHasStarted(state, 1, 2)).toBe(false);
  expect(overHasStarted(state, 2, 1)).toBe(false);
  expect(nextOpenOver(state)).toEqual({ innings: 1, over: 2 });
});

test('1000 random balls never break the rules', () => {
  let state = newInnings(1, 1);
  for (let i = 0; i < 1000; i++) {
    const { ball, state: next } = playBall(state, randomOutcome());
    expect(ball.batter).toBeTruthy();
    expect(ball.bowler).toBeTruthy();
    expect(ball.over_no).toBeLessThanOrEqual(20);
    expect(next.striker).not.toBe(next.nonStriker);
    state = next;
  }
});
