import { useState } from 'react';

/** Remembers what the customer put in the cart. */
export function useCart() {
  const [items, setItems] = useState([]);
  const add = (product) => setItems((list) => [...list, product]);
  const total = items.reduce((sum, p) => sum + p.price, 0);
  return { items, add, total };
}
