const express = require('express');
const db = require('../db');

const router = express.Router();

router.post('/stripe', async (req, res) => {
  const event = req.body;
  if (event.type === 'payment_intent.succeeded') {
    await db.query('UPDATE orders SET paid = true WHERE id = $1', [event.data.object.metadata.orderId]);
  }
  res.json({ received: true });
});

module.exports = router;
