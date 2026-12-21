import { openDatabase, seedDatabase } from './db.mjs';

const reset = process.argv[2] === '--reset';
if (process.argv.slice(2).length > (reset ? 1 : 0)) throw new Error('Usage: node seed.mjs [--reset]');
const db = openDatabase();
try {
  const credentials = seedDatabase(db, { reset });
  if (!credentials) {
    console.log('Sample data already initialized. Stop the service and run npm run reset to generate new credentials.');
  } else {
    console.log('Temporary demo accounts (keep these local):');
    for (const [username, password] of Object.entries(credentials)) console.log(`${username}: ${password}`);
  }
} finally {
  db.close();
}
