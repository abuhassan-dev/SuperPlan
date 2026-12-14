import { loadStripe } from '@stripe/stripe-js';
import { useCart } from '../lib/cart.js';
import { createOrder } from '../lib/api.js';

export default function Checkout() {
  const { items } = useCart();
  async function pay() {
    await loadStripe('pk_test_51Hxxxxxxxxxxxxxxxxxxxxxx');
    await createOrder(items, localStorage.getItem('token'));
  }
  return <button onClick={pay}>Pay now</button>;
}
