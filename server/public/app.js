import { api, currentUser, setSession } from './api.js';
import { connectLive } from './live.js';

const MATCH = '/matches/demo';
const BALLS_SHOWN = 60;
const MESSAGES_SHOWN = 100;
const BUCKETS = ['0-5', '6-10', '11+'];
const SUGGESTIONS = ['What is the score?', 'Who is the top scorer?', 'What is the run rate?'];

const $ = (id) => document.getElementById(id);

let score = null;
let balls = [];
let myPicks = [];
let leaderboard = null;
let sendingPick = false;

// Builds an element. Text is always added as text, never as HTML,
// so a chat message can't run code on this page.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const note = (text, tag = 'p') => el(tag, { className: 'note', textContent: text });

// ---- Score and balls ----

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function chip(ball) {
  const text = ball.is_wicket ? 'W' : ball.extra_type === 'wide' ? 'wd' : ball.extra_type === 'noball' ? 'nb' : String(ball.runs_bat);
  const label = ball.is_wicket ? 'Wicket' : ball.extra_type === 'wide' ? 'Wide' : ball.extra_type === 'noball' ? 'No-ball' : plural(ball.runs_bat, 'run');
  const kind = ball.is_wicket ? 'wicket' : ball.runs_bat >= 4 ? 'boundary' : '';
  return el('span', { className: `chip ${kind}` },
    el('span', { textContent: text, ariaHidden: 'true' }),
    el('span', { className: 'sr-only', textContent: label }));
}

function renderScore() {
  $('teams').textContent = `${score.battingTeam} batting, ${score.innings === 1 ? 'first' : 'second'} innings`;
  $('total').textContent = `${score.runs}/${score.wickets}`;
  $('overs').textContent = `${score.overs} overs`;
  const parts = [`Run rate ${score.runRate.toFixed(2)}`];
  if (score.target) parts.push(`need ${score.target - score.runs} more to win`);
  else if (score.lastResult && score.runs + score.wickets < 10) parts.push(`last match: ${score.lastResult}`);
  $('situation').textContent = parts.join(', ');
  $('players').textContent = `${score.striker}* and ${score.nonStriker}. Bowling: ${score.bowler}`;
}

function renderBalls() {
  const last = balls.at(-1);
  const thisOver = last ? balls.filter((b) => b.game === last.game && b.innings === last.innings && b.over_no === last.over_no) : [];
  $('this-over').replaceChildren(...thisOver.map((b) => el('li', {}, chip(b))));
  $('balls').replaceChildren(...(balls.length
    ? balls.toReversed().map((b) => el('li', {},
      el('span', { className: 'when', textContent: `${b.over_no - 1}.${b.ball_in_over}` }),
      chip(b),
      el('p', { textContent: b.commentary || `${b.bowler} to ${b.batter}` })))
    : [note('No balls yet. The next one is seconds away.', 'li')]));
}

// After a reconnect many balls arrive at once, so draw at most once per frame.
let drawPlanned = false;
function drawSoon() {
  if (drawPlanned) return;
  drawPlanned = true;
  requestAnimationFrame(() => {
    drawPlanned = false;
    renderBalls();
    if (score) { renderScore(); renderPredict(); }
  });
}

function announce(ball) {
  if (ball.is_wicket) $('announcer').textContent = `Wicket. ${ball.batter} is out.`;
  else if (ball.runs_bat >= 4) $('announcer').textContent = `${ball.batter} hits ${ball.runs_bat}.`;
}

// The full scorecard loads when opened, and again after every over.
async function loadScorecard() {
  if (!$('scorecard').open) return;
  try {
    const { scorecard } = await api(`${MATCH}/scoreboard`);
    $('scorecard-tables').replaceChildren(note('Updates after every over.'), ...scorecard.flatMap((card) => [
      table(`${card.innings === 1 ? 'India' : 'Australia'} batting`, ['Batter', 'Runs', 'Balls', '4s', '6s'],
        card.batters.map((b) => cells([b.out ? `${b.name} (out)` : b.name, b.runs, b.balls, b.fours, b.sixes]))),
      table(`${card.innings === 1 ? 'Australia' : 'India'} bowling`, ['Bowler', 'Overs', 'Runs', 'Wickets'],
        card.bowlers.map((b) => cells([b.name, b.overs, b.runs, b.wickets]))),
    ]));
  } catch (e) {
    $('scorecard-tables').replaceChildren(note(e.message));
  }
}
$('scorecard').addEventListener('toggle', loadScorecard);

// ---- Predictions ----

const samePick = (p) => score.nextPrediction && p.game === score.game
  && p.innings === score.nextPrediction.innings && p.over === score.nextPrediction.over;

let predictKey = '';
function renderPredict() {
  const next = score.nextPrediction;
  const pick = myPicks.find(samePick);
  // Redraw only when something changed, so keyboard focus isn't lost every ball.
  const key = JSON.stringify([next, pick?.bucket, sendingPick, !!currentUser()]);
  if (key === predictKey) return;
  const overChanged = predictKey && JSON.stringify(JSON.parse(predictKey)[0]) !== JSON.stringify(next);
  predictKey = key;
  if (overChanged) $('predict-status').textContent = '';

  if (!next) {
    $('predict-question').textContent = 'This is the last over. Predictions open again when the next match starts.';
    $('buckets').replaceChildren();
    return;
  }
  const team = next.innings === 1 ? 'India' : 'Australia';
  $('predict-question').textContent = `How many runs will ${team} score in over ${next.over}?`;

  if ($('buckets').children.length !== BUCKETS.length) {
    $('buckets').replaceChildren(...BUCKETS.map((bucket) => {
      const button = el('button', { type: 'button' }, el('strong', { textContent: bucket.replace('-', '–') }), 'runs');
      button.addEventListener('click', () => placePick(bucket));
      return button;
    }));
  }
  [...$('buckets').children].forEach((button, i) => {
    button.setAttribute('aria-pressed', String(pick?.bucket === BUCKETS[i]));
    button.disabled = !!pick || sendingPick;
  });
  if (!$('predict-status').textContent) {
    $('predict-status').textContent = pick
      ? `You picked ${pick.bucket} for this over.`
      : 'Exact: 10 points. One group away: 3 points. You can’t change a pick.';
  }
}

async function placePick(bucket) {
  if (!currentUser()) return openAuth('Log in to save your prediction.');
  const { innings, over } = score.nextPrediction;
  sendingPick = true;
  $('predict-status').textContent = 'Saving…';
  renderPredict();
  let message;
  try {
    const { prediction } = await api(`${MATCH}/predictions`, { innings, over, bucket });
    myPicks.unshift(prediction);
    message = `Saved: ${bucket} runs in over ${over}.`;
  } catch (e) {
    message = e.message;
  }
  sendingPick = false;
  renderPredict();
  $('predict-status').textContent = message;
  renderMyPicks();
}

function table(caption, headings, rows) {
  return el('table', {}, ...(caption ? [el('caption', { textContent: caption })] : []),
    el('thead', {}, el('tr', {}, ...headings.map((h) => el('th', { scope: 'col', textContent: h })))),
    el('tbody', {}, ...rows));
}
const cells = (values, className = '') => el('tr', { className }, ...values.map((v) => el('td', { textContent: v })));

function renderMyPicks() {
  if (!myPicks.length) return $('my-picks').replaceChildren();
  $('my-picks').replaceChildren(table('Your last picks', ['Over', 'Pick', 'Runs', 'Points'], myPicks.slice(0, 5).map((p) =>
    cells([p.over, p.bucket.replace('-', '–'), p.overRuns ?? '–', p.status === 'open' ? 'waiting' : p.status === 'void' ? 'not bowled' : p.points]))));
}

function renderLeaderboard() {
  if (!leaderboard) return;
  if (!leaderboard.length) return $('leaderboard').replaceChildren(note('No predictions yet. Make the first one.'));
  const me = currentUser()?.id;
  const shown = leaderboard.filter((row, i) => i < 10 || row.userId === me);
  $('leaderboard').replaceChildren(table('', ['Rank', 'Fan', 'Exact', 'Points'],
    shown.map((r) => cells([r.rank, r.name, `${r.correct} of ${r.played}`, r.points], r.userId === me ? 'me' : ''))));
}

// ---- Chat ----

const messageRow = (m) => el('li', {}, el('strong', { textContent: m.name }), m.text);

function addMessage(message) {
  const list = $('messages');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  list.querySelector('.note')?.remove();
  list.append(messageRow(message));
  while (list.children.length > MESSAGES_SHOWN) list.firstChild.remove();
  if (atBottom) list.scrollTop = list.scrollHeight; // don't pull people away from older messages
}

async function loadChat() {
  try {
    const { messages } = await api(`${MATCH}/chat`);
    $('messages').replaceChildren(...(messages.length ? messages.map(messageRow) : [note('No messages yet. Say hello.', 'li')]));
    $('messages').scrollTop = $('messages').scrollHeight;
  } catch {
    if ($('messages').querySelector('.note')) $('messages').replaceChildren(note('Chat could not load. It will try again when you reconnect.', 'li'));
  }
}

$('chat-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('chat-text');
  const text = input.value.trim();
  if (!text) return;
  const button = event.submitter || $('chat-form').querySelector('button');
  button.disabled = true;
  $('chat-status').textContent = '';
  try {
    await api(`${MATCH}/chat`, { text }); // it appears when the live feed sends it back
    if (input.value.trim() === text) input.value = '';
  } catch (e) {
    $('chat-status').textContent = e.message;
  }
  button.disabled = false;
  input.focus();
});

// ---- Ask ----

async function ask(question) {
  const button = $('ask-form').querySelector('button');
  button.disabled = true;
  const answer = el('p', { textContent: 'Checking the scorecard…' });
  $('answers').prepend(el('div', {}, el('strong', { textContent: question }), answer));
  try {
    answer.textContent = (await api(`${MATCH}/ask`, { question })).answer;
  } catch (e) {
    answer.className = 'error';
    answer.textContent = e.message;
  }
  button.disabled = false;
  return answer.textContent;
}

$('ask-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const question = $('ask-text').value.trim();
  if (!question || $('ask-form').querySelector('button').disabled) return;
  $('ask-text').value = '';
  ask(question);
});

$('suggestions').append(...SUGGESTIONS.map((question) => {
  const button = el('button', { type: 'button', className: 'secondary', textContent: question });
  button.addEventListener('click', () => ask(question));
  return button;
}));

// Ask by voice: the browser turns speech into text, we ask the same way as typing,
// and the browser reads the answer aloud.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const VOICE_ERRORS = {
  'not-allowed': 'The microphone is blocked. Allow it in your browser settings and try again.',
  'no-speech': 'I didn’t hear anything. Please try again.',
};

function speak(text) {
  if (!window.speechSynthesis) return;
  const speech = new SpeechSynthesisUtterance(text.replace(/(\d+)\/(\d+)/, '$1 for $2')); // "95/4" is said "95 for 4"
  speech.lang = 'en-IN';
  speechSynthesis.cancel();
  speechSynthesis.speak(speech);
}

if (Recognition) {
  const button = $('voice');
  const recognition = new Recognition();
  recognition.lang = 'en-IN';
  let listening = false;
  const setListening = (on) => {
    listening = on;
    button.setAttribute('aria-pressed', String(on));
    button.textContent = on ? 'Listening… tap to stop' : 'Ask by voice';
  };
  button.hidden = false;
  button.addEventListener('click', () => {
    if (listening) return recognition.stop();
    window.speechSynthesis?.cancel();
    $('voice-status').textContent = '';
    setListening(true);
    recognition.start();
  });
  recognition.onresult = async (event) => speak(await ask(event.results[0][0].transcript));
  recognition.onerror = (event) => {
    if (event.error !== 'aborted') $('voice-status').textContent = VOICE_ERRORS[event.error] || 'Voice did not work. Please type your question.';
  };
  recognition.onend = () => setListening(false);
}

// ---- Log in and sign up ----

let signingUp = false;

function setAuthMode(signup) {
  signingUp = signup;
  $('auth-title').textContent = $('auth-submit').textContent = signup ? 'Create an account' : 'Log in';
  $('auth-switch').textContent = signup ? 'Have an account? Log in' : 'New here? Create an account';
  $('name-field').hidden = !signup;
  $('name').required = signup;
  $('password').autocomplete = signup ? 'new-password' : 'current-password';
  $('auth-error').textContent = '';
}

function openAuth(message = '') {
  setAuthMode(false);
  $('auth-error').textContent = message;
  $('auth').showModal();
}

$('auth-switch').addEventListener('click', () => setAuthMode(!signingUp));
$('auth-close').addEventListener('click', () => $('auth').close());
$('chat-login').addEventListener('click', () => openAuth());

$('auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('auth-submit').disabled = true;
  $('auth-error').textContent = '';
  try {
    const { name, email, password } = Object.fromEntries(new FormData(event.target));
    const session = signingUp
      ? await api('/auth/signup', { name, email, password })
      : await api('/auth/login', { email, password });
    setSession(session);
    event.target.reset();
    $('auth').close();
  } catch (e) {
    $('auth-error').textContent = e.message;
  }
  $('auth-submit').disabled = false;
});

async function loadMyPicks() {
  if (!currentUser()) myPicks = [];
  else {
    try { myPicks = (await api(`${MATCH}/predictions`)).predictions; } catch {}
  }
  renderMyPicks();
  if (score) renderPredict();
}

function renderAccount() {
  const user = currentUser();
  const button = el('button', { type: 'button', textContent: user ? 'Log out' : 'Log in' });
  button.addEventListener('click', () => (currentUser() ? setSession(null) : openAuth()));
  $('account').replaceChildren(...(user ? [el('span', { textContent: user.name })] : []), button);
  $('chat-form').hidden = !user;
  $('chat-login').hidden = !!user;
  $('admin').hidden = user?.role !== 'admin';
  $('predict-status').textContent = '';
  predictKey = '';
  renderLeaderboard();
  loadMyPicks();
}
document.addEventListener('session', renderAccount);

$('simulate').addEventListener('click', async () => {
  $('simulate').disabled = true;
  try {
    const { ball } = await api(`${MATCH}/simulate`, {});
    $('simulate-status').textContent = `Ball ${ball.seq} bowled.`;
  } catch (e) {
    $('simulate-status').textContent = e.message;
  }
  $('simulate').disabled = false;
});

// ---- Tabs (phones only) ----

$('tabs').addEventListener('click', (event) => {
  const { tab } = event.target.dataset;
  if (!tab) return;
  $('main').dataset.tab = tab;
  for (const button of $('tabs').children) button.toggleAttribute('aria-current', button === event.target);
  event.target.setAttribute('aria-current', 'true');
  if (tab === 'chat') $('messages').scrollTop = $('messages').scrollHeight;
});

// ---- Live feed ----

function onMessage(msg) {
  if (msg.type === 'ball') {
    balls = [...balls, msg].slice(-BALLS_SHOWN);
    announce(msg);
    drawSoon();
  } else if (msg.type === 'score') {
    score = msg;
    drawSoon();
  } else if (msg.type === 'commentary') {
    const ball = balls.find((b) => b.seq === msg.seq);
    if (ball) { ball.commentary = msg.text; drawSoon(); }
  } else if (msg.type === 'chat') {
    addMessage(msg.message);
  } else if (msg.type === 'leaderboard') { // sent after every over
    leaderboard = msg.leaderboard;
    renderLeaderboard();
    loadScorecard();
    if (myPicks.some((p) => p.status === 'open')) loadMyPicks();
    if (score) $('announcer').textContent = `End of over. ${score.battingTeam} ${score.runs} for ${score.wickets}.`;
  }
}

async function loadExtras() {
  loadChat();
  loadMyPicks();
  try {
    leaderboard = (await api(`${MATCH}/leaderboard`)).leaderboard;
    renderLeaderboard();
  } catch {
    if (!leaderboard) $('leaderboard').replaceChildren(note('The leaderboard could not load. It updates after every over.'));
  }
}

let wasOffline = false;
function onState(state) {
  $('connection').dataset.state = state;
  $('connection').textContent = state === 'live' ? 'Live' : 'Reconnecting';
  if (state === 'live' && wasOffline) loadExtras(); // balls replay by themselves, the rest is fetched again
  wasOffline = state !== 'live';
}

async function start() {
  try {
    const { matches } = await api('/matches');
    const match = matches.find((m) => m.id === 'demo');
    ({ balls } = await api(`${MATCH}/balls?since=${Math.max(0, match.lastSeq - BALLS_SHOWN)}`));
    balls = balls.slice(-BALLS_SHOWN);
    score = match.score;
  } catch (e) {
    $('connection').dataset.state = 'offline';
    $('connection').textContent = 'Offline';
    $('teams').textContent = 'The score could not load';
    const again = el('button', { type: 'button', className: 'secondary', textContent: 'Try again' });
    again.addEventListener('click', () => { again.disabled = true; start(); });
    $('balls').replaceChildren(el('li', { className: 'note' }, el('p', { textContent: e.message }), again));
    return;
  }
  renderScore();
  renderBalls();
  renderPredict();
  loadExtras();
  connectLive({ matchId: 'demo', since: balls.at(-1)?.seq || 0, onMessage, onState });
}

renderAccount();
start();
