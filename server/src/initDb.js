const fs = require('fs');
const path = require('path');
const pool = require('./db');

(async () => {
  try {
    await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    console.log('DB ready');
  } catch (e) {
    console.error('DB init failed:', e.message);
  } finally {
    await pool.end();
  }
})();