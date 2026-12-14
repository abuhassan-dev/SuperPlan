const test = require('node:test');
const assert = require('node:assert');
const orders = require('../src/routes/orders');

test('orders router exists', () => {
  assert.ok(orders);
});
