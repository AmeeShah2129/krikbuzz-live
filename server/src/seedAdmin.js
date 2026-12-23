require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./db');

(async () => {
  try {
    const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
    await pool.query(
      `INSERT INTO users (email, name, password_hash, role)
       VALUES ($1,'Admin',$2,'admin')
       ON CONFLICT (email) DO UPDATE SET role='admin', password_hash=$2`,
      [process.env.ADMIN_EMAIL.toLowerCase(), hash]
    );
    console.log('Admin ready');
  } catch (e) {
    console.error('Seed failed:', e.message);
  } finally {
    await pool.end();
  }
})();