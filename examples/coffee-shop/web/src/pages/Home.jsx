import { useEffect, useState } from 'react';
import { getProducts } from '../lib/api.js';
import ProductCard from '../components/ProductCard.jsx';

export default function Home() {
  const [products, setProducts] = useState([]);
  useEffect(() => { getProducts().then(setProducts).catch(() => setProducts([])); }, []);
  return <main>{products.map((p) => <ProductCard key={p.id} product={p} />)}</main>;
}
