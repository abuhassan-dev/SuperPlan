import { removeProduct } from '../lib/api.js';

export default function Admin() {
  return <button onClick={() => removeProduct(1)}>Remove product 1</button>;
}
