// Every request the storefront sends to the server goes through here.
export async function getProducts() {
  const res = await fetch('/api/products');
  return res.json();
}

export async function createOrder(items, token) {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) throw new Error('Order failed');
  return res.json();
}

export async function removeProduct(id) {
  return fetch(`/api/admin/products/${id}`, { method: 'DELETE' });
}
