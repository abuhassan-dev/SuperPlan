const sendgrid = require('@sendgrid/mail');

sendgrid.setApiKey(process.env.SENDGRID_API_KEY);

/** Emails the customer to say their order went through. */
async function sendConfirmation(to, orderId) {
  return sendgrid.send({ to, from: 'orders@example.com', subject: 'Your order', text: `Order ${orderId} is confirmed.` });
}

module.exports = { sendConfirmation };
