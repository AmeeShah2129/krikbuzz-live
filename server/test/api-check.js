// Checks every endpoint on a running server.
// Usage: node test/api-check.js [baseUrl]
// Set ADMIN_EMAIL and ADMIN_PASSWORD (or use .env) to include the admin check.
require('dotenv').config({ quiet: true });

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
let failed = 0;

function check(name, ok, got) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `: got ${JSON.stringify(got)}`}`);
}

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(90000),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const expectStatus = (name, res, status) => check(`${name} -> ${status}`, res.status === status, res);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const m = '/api/matches/demo';

(async () => {
  console.log(`Testing ${base}. Takes up to 1 minute.\n`);
  let r = await call('GET', '/api/health');
  check('health', r.status === 200 && r.body.status === 'ok', r);

  // Accounts
  const email = `check-${Date.now()}@example.com`;
  const account = { email, password: 'secret123', name: 'Check Fan' };
  r = await call('POST', '/api/auth/signup', { ...account, role: 'admin' });
  check('signup -> 201, always a fan', r.status === 201 && r.body.token && r.body.user.role === 'fan', r);
  expectStatus('signup with a used email', await call('POST', '/api/auth/signup', account), 409);
  expectStatus('signup with bad data', await call('POST', '/api/auth/signup', { email: 'x' }), 400);
  r = await call('POST', '/api/auth/login', account);
  check('login -> 200', r.status === 200 && r.body.token, r);
  const fan = r.body.token;
  expectStatus('login with a wrong password', await call('POST', '/api/auth/login', { ...account, password: 'nope' }), 401);

  // Match
  r = await call('GET', '/api/matches');
  const match = r.body.matches.find((x) => x.id === 'demo');
  check('matches include demo', !!match, r);
  const since = Math.max(0, match.lastSeq - 10);
  r = await call('GET', `${m}/balls?since=${since}`);
  check('balls are in order with no gaps', r.body.balls.length > 0 && r.body.balls.every((b, i) => b.seq === since + 1 + i), r);
  expectStatus('unknown match', await call('GET', '/api/matches/nope/balls'), 404);

  // Admin only
  expectStatus('simulate without login', await call('POST', `${m}/simulate`), 401);
  expectStatus('simulate as a fan', await call('POST', `${m}/simulate`, {}, fan), 403);
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  r = ADMIN_EMAIL && await call('POST', '/api/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (r?.status === 200) {
    r = await call('POST', `${m}/simulate`, {}, r.body.token);
    check('simulate as admin -> 200 with a ball', r.status === 200 && r.body.ball.seq > 0, r);
  } else {
    console.log('SKIP  simulate as admin (no working ADMIN_EMAIL and ADMIN_PASSWORD)');
  }

  // Predictions. In the last over of a match nothing is open, so wait a little.
  let next = null;
  while (!next) {
    next = (await call('GET', '/api/matches')).body.matches[0].score.nextPrediction;
    if (!next) await sleep(2000);
  }
  // Two overs ahead, so the over cannot start while we test.
  const pick = { innings: next.innings, over: Math.min(20, next.over + 1), bucket: '6-10' };
  expectStatus('prediction without login', await call('POST', `${m}/predictions`, pick), 401);
  expectStatus('prediction with a bad bucket', await call('POST', `${m}/predictions`, { ...pick, bucket: '7' }, fan), 400);
  expectStatus('prediction', await call('POST', `${m}/predictions`, pick, fan), 201);
  expectStatus('same over again', await call('POST', `${m}/predictions`, pick, fan), 409);
  if (next.over > 1) {
    expectStatus('over that already started', await call('POST', `${m}/predictions`, { ...pick, over: next.over - 1 }, fan), 409);
  }
  r = await call('GET', `${m}/leaderboard`);
  check('leaderboard', r.status === 200 && Array.isArray(r.body.leaderboard) && r.body.leaderboard[0].rank === 1, r);

  // Ask
  r = await call('POST', `${m}/ask`, { question: 'What is the score?' });
  check('ask: score is answered', r.status === 200 && /\d+\/\d+/.test(r.body.answer), r);
  for (const question of ['Who will win?', "What is Kohli's career average?"]) {
    r = await call('POST', `${m}/ask`, { question });
    check(`ask: "${question}" is refused`, r.status === 200 && r.body.answered === false, r);
  }
  expectStatus('ask with no question', await call('POST', `${m}/ask`, {}), 400);

  // Chat. These are 6 messages in a row, so the 6th must be refused.
  expectStatus('chat without login', await call('POST', `${m}/chat`, { text: 'hi' }), 401);
  expectStatus('chat', await call('POST', `${m}/chat`, { text: 'What a match!' }, fan), 201);
  expectStatus('abusive chat', await call('POST', `${m}/chat`, { text: 'you are a fucking idiot' }, fan), 422);
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await call('POST', `${m}/chat`, { text: `Come on! ${i}` }, fan)).status);
  check('6th message in 10 seconds -> 429', statuses.join() === '201,201,201,429', statuses);
  r = await call('GET', `${m}/chat`);
  check('blocked message was not saved', r.body.messages.length > 0 && !r.body.messages.some((x) => /idiot/.test(x.text)), r);

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('Test stopped:', e.message === 'fetch failed' ? `cannot reach ${base}` : e);
  process.exit(1);
});
