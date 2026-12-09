/**
 * Seed the database manually:  npm run seed
 * Needs a real MONGO_URI in .env (persistent DB) — with the in-memory demo
 * mode the server seeds itself on boot instead (SEED_SAMPLE_DATA=true).
 */
require('dotenv').config();
const { connectDB, disconnectDB } = require('../config/dbConnection');
const { seedIfEmpty } = require('../utils/seedData');

(async () => {
  try {
    if (!process.env.MONGO_URI) {
      console.log('No MONGO_URI set — start the server (npm run dev) and it seeds the in-memory demo DB on boot.');
      process.exit(0);
    }
    await connectDB();
    const seeded = await seedIfEmpty();
    console.log(seeded ? 'Database seeded.' : 'Database already has data — seed skipped.');
    await disconnectDB();
    process.exit(0);
  } catch (err) {
    console.error('Seeding failed:', err.message);
    process.exit(1);
  }
})();
