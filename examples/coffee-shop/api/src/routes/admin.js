const express = require('express');
const db = require('../db');

const router = express.Router();

router.delete('/products/:id', async (req, res) => {
  await db.query('DELETE FROM products WHERE id = $1', [req.params.id]);
  res.status(204).end();
});

module.exports = router;
