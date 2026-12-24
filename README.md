# Krikbuzz Live

A live cricket match page: a ball every 2 seconds, over predictions, fan chat, AI commentary and questions about the match.

**Live app:** https://krikbuzz-live-4nu8.onrender.com

It runs on Render's free plan. A monitor keeps it awake, but if it was asleep, the first load can take about a minute.

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan | `fan@example.com` | `KrikFan2026` |
| Admin | `admin@example.com` | `KrikAdmin2026` |

These are demo accounts. The admin's only extra power is the "Bowl a ball now" button.

## Features

| Feature | Status |
|---|---|
| Health check, signup, login (JWT), fan and admin roles | Done |
| Endless match with a ball every 2 seconds, saved before it is sent | Done |
| Live feed with replay after a disconnect, no gaps or repeats | Done |
| Scoreboard worked out from legal balls | Done |
| Predictions: locked at the over's first ball, one per over, 10/3/0 points | Done |
| Leaderboard | Done |
| Chat with rate limit and moderation | Done |
| AI commentary for every ball, with built-in lines as a backup | Done |
| Ask the match, with refusals | Done |
| Full scorecard for batters and bowlers | Done |
| Bonus: ask the match by voice, and hear the answer (Chrome, Edge and Safari) | Done |
| Phone-first page with loading, empty and error states | Done |
| Two servers sharing one live feed (Redis) | Not built |
| AI innings summary, push notifications, offline app (PWA) | Not built |

## Run it on your computer

You need Node 20 or newer and a Postgres database that accepts SSL (a free Neon database works).

```bash
cd server
npm install
cp .env.example .env    # then fill in DATABASE_URL and JWT_SECRET
npm start
```

Open http://localhost:3000. The server creates its tables and the admin when it starts.

Use a separate database for local work. Each running server adds balls to the `demo` match.

## Tests

```bash
npm test                          # rules, points, locking, rate limit, word filter, AI checks
npm run test:api                  # every endpoint, on a running server
npm run test:live                 # live feed: timing, replay, 50 viewers at once
```

Add a URL to test another server: `npm run test:live -- https://krikbuzz-live-4nu8.onrender.com`

Live feed check on the deployed app, 24 Dec 2026:

| Check | Limit | Result |
|---|---|---|
| Slowest gap between balls | 3 s | 2.00 s |
| First to last of 50 viewers getting a ball | 1 s | 42 ms |
| Reconnect | no gaps, no repeats | passed |

## API

Send the login token as `Authorization: Bearer <token>`.

| Endpoint | Login | Notes |
|---|---|---|
| `GET /api/health` | | `{status:"ok"}` |
| `POST /api/auth/signup` | | `{email, password, name}`. Always creates a fan |
| `POST /api/auth/login` | | `{email, password}` |
| `GET /api/matches` | | Matches with the live score |
| `GET /api/matches/:id/balls?since=` | | Balls after that `seq` |
| `GET /api/matches/:id/scoreboard` | | Totals and player figures |
| `POST /api/matches/:id/simulate` | Admin | Bowls one extra ball |
| `POST /api/matches/:id/predictions` | Fan | `{innings, over, bucket}`. 409 if locked or repeated |
| `GET /api/matches/:id/predictions` | Fan | Your last 10 picks |
| `GET /api/matches/:id/leaderboard` | | |
| `GET /api/matches/:id/chat` | | Last 50 messages |
| `POST /api/matches/:id/chat` | Fan | `{text}`. 422 if abusive, 429 after 5 in 10 seconds |
| `POST /api/matches/:id/ask` | | `{question}` |
| `WS /ws?matchId=&since=` | | Message types: `ball`, `score`, `commentary`, `chat`, `leaderboard` |

## How AI was used

**In the app** (Google Gemini, optional): commentary, a second check on chat messages, and working out which question a fan asked. AI never supplies a number in an answer. See [ARCHITECTURE.md](ARCHITECTURE.md#how-ai-is-kept-honest).

**To build it:** I used an AI assistant throughout.

| Part | What AI did | How it was checked |
|---|---|---|
| Server, database, live feed | Wrote the code and explained the steps | I ran the live feed check on my computer and on the deployed app |
| Predictions, chat, AI features, web page | Wrote the code | Unit tests, endpoint tests and browser tests |
| Bug hunting | Found a crash when the database drops an idle connection, a missing `ws` package, and balls filling the database | Reproduced, fixed and tested again |
| Tests and documents | Wrote the first versions | Run against a real Postgres database |

I set up the accounts, databases, hosting, secrets and monitoring, ran the code and deployed it. No code was copied from other entries.
