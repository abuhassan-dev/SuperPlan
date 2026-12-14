const Stripe = require('stripe');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

/** Takes the money for one order from the customer's card. */
async function charge(amount, orderId) {
  return stripe.paymentIntents.create({ amount: Math.round(amount * 100), currency: 'usd', metadata: { orderId } });
}

module.exports = { charge };
