require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/matches', require('./routes/matches'));

const server = http.createServer(app);
require('./hub').attach(server);

const port = process.env.PORT || 3000;
server.listen(port, () => {
  console.log('Server on ' + port);
  if (process.env.SIM_ENABLED !== 'false') require('./services/simulator').start('demo');
});