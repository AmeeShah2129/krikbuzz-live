const { bucketFor, pointsFor, validate } = require('./predictions');
const { createLimiter } = require('./rateLimit');
const { hasBadWords } = require('./moderation');
const { builtInLine, isGrounded, checkLines } = require('./commentary');
const { matchRules } = require('./ask');
const { parseJson } = require('./llm');

describe('prediction points', () => {
  test('bucket edges', () => {
    expect([0, 5, 6, 10, 11, 30].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });
  test('10 for exact, 3 for next to it, 0 for far away', () => {
    expect(pointsFor('6-10', 8)).toBe(10);
    expect(pointsFor('0-5', 8)).toBe(3);
    expect(pointsFor('11+', 8)).toBe(3);
    expect(pointsFor('0-5', 15)).toBe(0);
  });
  test('bad picks are rejected', () => {
    expect(validate({ innings: 1, over: 3, bucket: '6-10' })).toBeNull();
    expect(validate({ innings: 3, over: 3, bucket: '6-10' })).toBeTruthy();
    expect(validate({ innings: 1, over: 21, bucket: '6-10' })).toBeTruthy();
    expect(validate({ innings: 1, over: '3', bucket: '6-10' })).toBeTruthy();
    expect(validate({ innings: 1, over: 3, bucket: '7' })).toBeTruthy();
  });
});

test('rate limit: the 6th message in 10 seconds waits, then works again', () => {
  const check = createLimiter(5, 10000);
  for (let i = 0; i < 5; i++) expect(check('amee', 1000 + i)).toBe(0);
  expect(check('amee', 2000)).toBe(9);
  expect(check('someone else', 2000)).toBe(0);
  expect(check('amee', 11001)).toBe(0);
});

describe('word filter', () => {
  test.each(['you are a fucking idiot', 'F.U.C.K you', 'fuuuuck', '$hit bowling', 'chutiya umpire',
    'you are pathetic', 'I will kill you', 'तू चूतिया है'])('blocks: %s', (text) => {
    expect(hasBadWords(text)).toBe(true);
  });
  test.each(['What a shot by Kohli!', 'terrible bowling today', 'that was a stupid shot', 'India will win this',
    'he is killing it today', 'Bumrah you beauty!!!', '100 runs needed @ 5 an over', 'yessss come onnnn', 'क्या शॉट है'])('allows: %s', (text) => {
    expect(hasBadWords(text)).toBe(false);
  });
});

describe('commentary', () => {
  const ball = { seq: 7, over_no: 3, ball_in_over: 2, batter: 'Kohli', bowler: 'Starc', runs_bat: 4, extras: 0, is_wicket: false };
  test('built-in lines use the names of this ball', () => {
    expect(builtInLine(ball)).toMatch(/Kohli/);
  });
  test('invented facts are rejected', () => {
    expect(isGrounded('Kohli drives Starc for four!', ball)).toBe(true);
    expect(isGrounded('Kohli reaches 50 with a four off Starc!', ball)).toBe(false);
    expect(isGrounded('Kohli smashes Starc for a six!', ball)).toBe(false);
    expect(isGrounded('Rohit and Kohli enjoy that one off Starc', ball)).toBe(false);
    expect(isGrounded('What a lovely shot that was!', ball)).toBe(false);
    expect(isGrounded('Kohli hits Starc for four in the final over!', ball)).toBe(false);
    const wicket = { ...ball, runs_bat: 0, is_wicket: true };
    expect(isGrounded('Starc strikes! Kohli departs.', wicket)).toBe(true);
    expect(isGrounded('Starc strikes! Kohli departs without scoring.', wicket)).toBe(false);
    expect(isGrounded('Gone! Starc traps Kohli right in front.', wicket)).toBe(false);
    expect(isGrounded('Edged and taken! Starc removes Kohli.', wicket)).toBe(false);
    expect(isGrounded('Kohli drives Starc through the covers!', ball)).toBe(false);
    expect(isGrounded(null, ball)).toBe(false);
  });
});

test('only AI lines that fit their kind of ball are kept', () => {
  const kept = checkLines({
    4: ['{batter} finds the boundary off {bowler}!', '{batter} hits {bowler} for a six!', '{batter} brings up his fifty!'],
    wicket: ['{bowler} gets {batter}, caught at slip!', '{bowler} removes {batter}, what a moment!'],
    0: 'not a list',
  });
  expect(kept).toEqual({
    4: ['{batter} finds the boundary off {bowler}!'],
    wicket: ['{bowler} removes {batter}, what a moment!'],
  });
  expect(checkLines(null)).toEqual({});
});

describe('ask the match', () => {
  test.each([
    ['Who is the top scorer?', 'top_scorer'],
    ['What is the score?', 'score'],
    ['What is the current run rate?', 'run_rate'],
    ['Who has taken the most wickets?', 'top_wicket_taker'],
    ['How many wickets have fallen?', 'wickets'],
    ['How many sixes have been hit?', 'boundaries'],
    ['How many runs has Kohli scored?', 'player'],
    ['Who is batting?', 'at_the_crease'],
  ])('%s -> %s', (question, intent) => {
    expect(matchRules(question).intent).toBe(intent);
  });
  test.each(['Who will win?', "What's Kohli's career average?", 'What is the weather?', 'Who won the last match?',
    'Will Rohit be the top scorer?'])('refuses: %s', (question) => {
    expect(matchRules(question).intent).toBe('none');
  });
  test('anything unclear is not guessed', () => {
    expect(matchRules('Tell me a joke')).toBeNull();
    expect(matchRules('Whose wicket tally leads the bowling?')).toBeNull();
  });
});

test('AI replies are read safely, even when they are messy', () => {
  expect(parseJson('```json\n{"abusive": true}\n```')).toEqual({ abusive: true });
  expect(parseJson('Sorry, I cannot help')).toBeNull();
  expect(parseJson('{broken')).toBeNull();
});
