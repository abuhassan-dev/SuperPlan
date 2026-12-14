const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM products ORDER BY name');
  res.json(rows);
});

router.get('/search', async (req, res) => {
  const { rows } = await db.query("SELECT * FROM products WHERE name LIKE '%" + req.query.q + "%'");
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM products WHERE id = $1', [req.params.id]);
  res.json(rows[0]);
});

module.exports = router;
