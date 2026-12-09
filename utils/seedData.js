const User = require('../models/user');
const Product = require('../models/product');
const Order = require('../models/order');

/**
 * Demo data so every API (including recommendations) is testable immediately.
 * Idempotent: does nothing if an admin account already exists.
 * Used automatically on boot (SEED_SAMPLE_DATA=true) and by scripts/seed.js.
 */
const SAMPLE_PRODUCTS = [
  { name: 'Wireless Noise-Cancelling Headphones', description: 'Over-ear Bluetooth headphones with active noise cancellation and 40-hour battery.', price: 129.99, category: 'Electronics', stock: 40, rating: 4.8, numReviews: 124, tags: ['audio', 'bluetooth', 'wireless'] },
  { name: 'Smart Watch Series 5', description: 'Fitness-tracking smartwatch with heart-rate, sleep tracking and a bright AMOLED display.', price: 199.99, category: 'Electronics', stock: 25, rating: 4.6, numReviews: 89, tags: ['wearable', 'fitness', 'bluetooth'] },
  { name: 'Mechanical Gaming Keyboard', description: 'Hot-swappable mechanical keyboard with RGB backlight and tactile switches.', price: 89.99, category: 'Electronics', stock: 60, rating: 4.7, numReviews: 210, tags: ['gaming', 'rgb'] },
  { name: 'Classic Cotton T-Shirt', description: 'Soft breathable cotton t-shirt in a regular fit.', price: 24.99, category: 'Fashion', stock: 200, rating: 4.3, numReviews: 340, tags: ['cotton', 'casual'] },
  { name: 'Denim Jacket', description: 'Timeless blue denim jacket with a modern tailored fit.', price: 59.99, category: 'Fashion', stock: 45, rating: 4.5, numReviews: 76, tags: ['denim', 'winter'] },
  { name: 'Ceramic Table Lamp', description: 'Minimal ceramic desk lamp with warm LED light.', price: 39.99, category: 'Home & Living', stock: 30, rating: 4.4, numReviews: 58, tags: ['lighting', 'decor'] },
  { name: 'Ergonomic Office Chair', description: 'Adjustable ergonomic chair with lumbar support for long work sessions.', price: 149.99, category: 'Home & Living', stock: 18, rating: 4.6, numReviews: 132, tags: ['furniture', 'office'] },
  { name: 'The Pragmatic Programmer', description: 'Classic software development book — 20th anniversary edition.', price: 44.99, category: 'Books', stock: 80, rating: 4.9, numReviews: 512, tags: ['programming', 'bestseller'] },
  { name: 'Node.js Design Patterns', description: 'Learn proven Node.js patterns for scalable server-side applications.', price: 39.99, category: 'Books', stock: 65, rating: 4.7, numReviews: 287, tags: ['programming', 'node'] },
  { name: 'Yoga Mat Pro', description: 'Non-slip 6mm yoga mat with alignment lines and carrying strap.', price: 29.99, category: 'Sports', stock: 120, rating: 4.5, numReviews: 193, tags: ['fitness', 'yoga'] },
];

async function seedIfEmpty() {
  const existingAdmin = await User.findOne({ email: 'admin@ecommerce.com' });
  if (existingAdmin) return false;

  const admin = await User.create({
    name: 'Store Admin',
    email: 'admin@ecommerce.com',
    password: 'Admin123!', // hashed by the model pre-save hook
    role: 'admin',
    address: { street: '1 Admin Way', city: 'Admin City', country: 'India' },
  });

  const customer = await User.create({
    name: 'Demo User',
    email: 'user@ecommerce.com',
    password: 'User123!',
    role: 'user',
    address: { street: '42 MG Road', city: 'Bengaluru', country: 'India' },
  });

  await User.create({
    name: 'Demo Guest',
    email: 'guest@ecommerce.com',
    password: 'Guest123!',
    role: 'guest',
  });

  const created = [];
  for (const p of SAMPLE_PRODUCTS) {
    created.push(await Product.create({ ...p, createdBy: admin._id, image: '' }));
  }

  // Sample orders so popularity/co-purchase recommendations have real signal.
  // Order 1 (Delivered): headphones + keyboard (Electronics buyer)
  await Order.create({
    user: customer._id,
    items: [
      { product: created[0]._id, quantity: 1, price: created[0].price },
      { product: created[2]._id, quantity: 1, price: created[2].price },
    ],
    totalPrice: created[0].price + created[2].price,
    status: 'Delivered',
    shippingAddress: customer.address,
  });

  // Order 2 (Shipped): programming books — frequently bought together
  await Order.create({
    user: customer._id,
    items: [
      { product: created[7]._id, quantity: 1, price: created[7].price },
      { product: created[8]._id, quantity: 1, price: created[8].price },
    ],
    totalPrice: created[7].price + created[8].price,
    status: 'Shipped',
    shippingAddress: customer.address,
  });

  // Order 3 (Pending, by admin): fashion items
  await Order.create({
    user: admin._id,
    items: [
      { product: created[3]._id, quantity: 2, price: created[3].price },
      { product: created[4]._id, quantity: 1, price: created[4].price },
    ],
    totalPrice: created[3].price * 2 + created[4].price,
    status: 'Pending',
    shippingAddress: admin.address,
  });

  console.log('Seeded demo users (admin@ecommerce.com / Admin123!, user@ecommerce.com / User123!, guest@ecommerce.com / Guest123!), '
    + `${created.length} products and 3 sample orders`);
  return true;
}

module.exports = { seedIfEmpty, SAMPLE_PRODUCTS };
