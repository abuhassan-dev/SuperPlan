import { useCart } from '../lib/cart.js';

export default function Cart() {
  const { items, total } = useCart();
  return <main><ul>{items.map((p) => <li key={p.id}>{p.name}</li>)}</ul><p>Total: {total}</p></main>;
}
