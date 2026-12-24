const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../db');

const makeToken = (u) =>
  jwt.sign({ id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: '7d' });
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

router.post('/signup', async (req, res) => {
  const body = req.body || {};
  const email = clean(body.email).toLowerCase();
  const name = clean(body.name);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^\S+@\S+$/.test(email) || !name || name.length > 40 || password.length < 6) {
    return res.status(400).json({ error: 'A valid email, a name (up to 40 characters) and a password of at least 6 characters are required' });
  }
  const hash = await bcrypt.hash(password, 10);
  // The role is never read from the request, so nobody can sign up as admin.
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3)
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [email, name, hash]
  );
  if (!rows[0]) return res.status(409).json({ error: 'Email already registered' });
  res.status(201).json({ token: makeToken(rows[0]), user: publicUser(rows[0]) });
});

router.post('/login', async (req, res) => {
  const body = req.body || {};
  const email = clean(body.email).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
  const { rows: [user] } = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Wrong email or password' });
  }
  res.json({ token: makeToken(user), user: publicUser(user) });
});

module.exports = router;
