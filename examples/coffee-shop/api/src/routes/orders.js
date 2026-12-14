const express = require('express');
const db = require('../db');
const { charge } = require('../services/payments');
const { sendConfirmation } = require('../services/email');

const router = express.Router();

router.post('/', async (req, res) => {
  const total = req.body.items.reduce((sum, item) => sum + item.price, 0);
  const { rows } = await db.query('INSERT INTO orders (user_id, total) VALUES ($1, $2) RETURNING id', [req.user.id, total]);
  await charge(total, rows[0].id);
  await sendConfirmation(req.user.email, rows[0].id);
  res.status(201).json({ id: rows[0].id });
});

router.get('/:id', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json(rows[0]);
});

module.exports = router;
