require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/matches', require('./routes/matches'));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('Server on ' + port));