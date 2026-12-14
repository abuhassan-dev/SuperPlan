import { useCart } from '../lib/cart.js';

export default function ProductCard({ product }) {
  const { add } = useCart();
  return (
    <article>
      <h3>{product.name}</h3>
      <div dangerouslySetInnerHTML={{ __html: product.description }} />
      <button onClick={() => add(product)}>Add to cart</button>
    </article>
  );
}
