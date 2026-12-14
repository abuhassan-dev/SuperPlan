const express = require('express');
const products = require('./routes/products');
const orders = require('./routes/orders');
const admin = require('./routes/admin');
const webhooks = require('./routes/webhooks');
const { requireUser } = require('./auth');

const app = express();
app.use(express.json());
app.use('/api/products', products);
app.use('/api/orders', requireUser, orders);
app.use('/api/admin', admin);
app.use('/api/webhooks', webhooks);

app.listen(3000);
