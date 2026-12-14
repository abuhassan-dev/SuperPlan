const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/** Runs one query against the shop database. */
function query(text, params) {
  return pool.query(text, params);
}

module.exports = { query };
