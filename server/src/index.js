require('dotenv').config({ quiet: true });
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const pool = require('./db');
const hub = require('./hub');
const matchData = require('./services/matchData');
const simulator = require('./services/simulator');
const { seedAdmin } = require('./seedAdmin');

const app = express();
app.set('trust proxy', 1); // Render sits in front of us; this gives the visitor's real IP
app.use(cors());
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/matches', require('./routes/matches'));

app.use((req, res) => res.status(404).json({ error: 'Not found' }));

// Express 5 sends every error here, including rejected promises in routes.
app.use((err, req, res, next) => {
  if (err.code === '23503') return res.status(401).json({ error: 'This account no longer exists' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error' : 'Invalid request' });
});

async function start() {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not set');
  await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  await seedAdmin();
  await matchData.loadAll();

  const server = http.createServer(app);
  const wss = hub.attach(server);
  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log('Server on ' + port);
    if (process.env.SIM_ENABLED !== 'false') simulator.start('demo');
  });

  // Render sends SIGTERM before a new version replaces this one. Closing the
  // sockets makes every browser reconnect to the new server and replay.
  process.on('SIGTERM', () => {
    simulator.stop();
    for (const ws of wss.clients) ws.close(1012, 'restarting');
    setTimeout(() => process.exit(0), 1000);
  });
}

start().catch((e) => {
  console.error('Could not start:', e.message);
  process.exit(1);
});
