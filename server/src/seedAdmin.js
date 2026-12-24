require('dotenv').config({ quiet: true });
const bcrypt = require('bcryptjs');
const pool = require('./db');

// Creates the admin, or updates the password if the admin already exists.
// The server runs this at every start when ADMIN_EMAIL and ADMIN_PASSWORD are set.
async function seedAdmin() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return false;
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  await pool.query(
    `INSERT INTO users (email, name, password_hash, role)
     VALUES ($1,'Admin',$2,'admin')
     ON CONFLICT (email) DO UPDATE SET role='admin', password_hash=$2`,
    [ADMIN_EMAIL.trim().toLowerCase(), hash]
  );
  return true;
}

module.exports = { seedAdmin };

// Only when run by hand: npm run seed:admin
if (require.main === module) {
  seedAdmin()
    .then((done) => console.log(done ? 'Admin ready' : 'Set ADMIN_EMAIL and ADMIN_PASSWORD first'))
    .catch((e) => console.error('Seed failed:', e.message))
    .finally(() => pool.end());
}
