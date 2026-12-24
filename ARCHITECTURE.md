# Architecture

```mermaid
flowchart LR
  B[Browser] -- "HTTP: login, predictions, chat, ask" --> E[Express routes]
  B <-- "WebSocket: live messages" --> H[hub.js]
  S[simulator.js, every 2 s] --> T["balls.js: save ball, score and points"]
  T --> P[(Postgres)]
  S -- "after saving" --> H
  S -. "not waited for" .-> C[commentary.js]
  C -. optional .-> G[Google Gemini]
  C --> H
  E --> P
  E --> H
  E -. "chat check, question type" .-> G
```

One Node process serves the page, the API, the live feed and the simulator. Postgres is the only place where data is kept.

## What happens every ball

1. The simulator starts a transaction and locks the match row, so two balls can never get the same `seq`.
2. The rules in `cricket.js` work out the ball and the new match state.
3. The ball, the match state and any prediction points are saved together. Either all of it is saved or none of it.
4. Only then is the ball sent to viewers.
5. Commentary is added afterwards as its own message, so slow AI can't delay a ball.

The match state is saved with every ball, so a restarted server continues from the exact next ball.

## Data model

| Table | What it holds | Important rule |
|---|---|---|
| `users` | Email, name, password hash, role | Email is unique |
| `matches` | Last `seq` and the match state | One row, locked for each ball |
| `balls` | Every ball and its commentary | `(match_id, seq)` is unique |
| `predictions` | Pick, status, points | One per user, game, innings and over |
| `chat_messages` | Messages that passed moderation | |

The demo match repeats forever. `game` counts the repeats, so over 5 today is not mixed up with over 5 in the next game. `seq` never resets.

## How a returning fan gets missed balls

The browser remembers the `seq` of its last ball and reconnects with `?since=<seq>`. The server first starts collecting new live messages for that viewer, then sends the missed balls from the database, then the collected messages. The `seq` check on both sides removes repeats.

The browser waits 1, 2, 4, 8, then 15 seconds between tries, with some randomness so everyone doesn't return at once. It also reconnects after 10 seconds of silence, because phones often lose signal without a "closed" event.

## How predictions stay fair

- **Locking is on the server.** Saving a pick takes a lock on the match row that makes the next ball wait. The over can't start between the check and the save.
- **Any first ball locks the over**, including a wide.
- **One pick per over** is enforced by a unique constraint in the database.
- **No double points.** Scoring only touches predictions that are still `open`, in the same transaction as the over's last ball.
- **Overs that are never bowled** become `void`.

## How AI is kept honest

- **Ask the match:** AI only picks a question type from a fixed list, such as `top_scorer`. Our code works out the answer from stored balls. Anything else is refused. Common questions are matched by simple rules and never reach the AI.
- **Commentary:** AI never sees the score. Every line is checked against its ball and rejected if it has an extra number, a wrong player, a milestone, how the batter got out, where the ball went, or runs or a wicket that didn't happen.
- **Chat:** a word list runs first. AI is a second check with a 2.5 second limit. If AI is down, the word list decides.

These commentary checks catch common inventions but not every possible one, such as a made-up shot type.

### An AI line for every ball, on a free plan

Gemini's free plan allows about 500 calls a day, and the match has 43,200 balls a day. One call per ball is not possible, so there are three levels:

1. **Big moments** (wickets, fours, sixes) get their own call while someone is watching, at most 200 a day and 15 seconds apart.
2. **All other balls** use a set of AI-written lines. One call an hour writes about 100 lines, sorted by what happened. Our code picks a line for the ball and fills in the names.
3. **Built-in lines** are used if AI is off or its lines fail the checks.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| One server process | Simple, and fits the free plan | No backup server; rate limits and the viewer list live in its memory |
| Keep only the last 1,800 balls (about 1 hour) | Ten days of balls made a full replay use more memory than the server has | Fans away for longer miss the older balls |
| Current game kept in memory | Scores and questions don't reload every ball | The code must keep it in step with the database |
| AI lines are reused within an hour | Every ball gets AI commentary for free | Regular viewers may notice repeats |
| Free AI plan | No cost | Google may use the text we send, such as chat messages, to improve its products |
| Plain HTML, CSS and JavaScript | No build step, small page | More hand-written screen updates than with a framework |
| If AI moderation fails, the message goes through the word list only | Chat keeps working | Subtle abuse can get through |

## What breaks first at 100,000 fans

The single Node process. Each ball causes about 3 messages, so 100,000 fans means about 150,000 sends per second from one CPU core, and the free server has only 512 MB of memory.

Next would be the database: after a restart every fan reconnects at once and each asks for missed balls.

The fix, in order:
1. Run several servers behind a load balancer, with Redis passing each ball to all of them.
2. Run the simulator as its own process.
3. Serve recent missed balls from memory instead of the database.
4. Join the ball, score and commentary into fewer messages.
5. Move rate limits to Redis so they are shared.
