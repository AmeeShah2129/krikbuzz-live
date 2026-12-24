-- Safe to run many times. The server also runs this file every time it starts.

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live',
  last_seq INTEGER NOT NULL DEFAULT 0
);

-- state = who is batting, the score and so on, saved together with every ball.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS state JSONB;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS last_ball_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS balls (
  id SERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over_no INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_bat INTEGER NOT NULL DEFAULT 0,
  extras INTEGER NOT NULL DEFAULT 0,
  extra_type TEXT,
  is_wicket BOOLEAN NOT NULL DEFAULT false,
  is_legal BOOLEAN NOT NULL DEFAULT true,
  commentary TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (match_id, seq)
);

-- The demo match repeats forever. game counts the repeats: 1, 2, 3...
ALTER TABLE balls ADD COLUMN IF NOT EXISTS game INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS predictions (
  id SERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over_no INTEGER NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','scored','void')),
  over_runs INTEGER,
  points INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (match_id, user_id, game, innings, over_no)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS predictions_over_idx ON predictions (match_id, game, innings, over_no);
CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages (match_id, id);

INSERT INTO matches (id, title, team_a, team_b)
VALUES ('demo', 'Demo Match: India vs Australia', 'India', 'Australia')
ON CONFLICT DO NOTHING;

-- An earlier version used this index. Nothing needs it now.
DROP INDEX IF EXISTS balls_match_innings_idx;
