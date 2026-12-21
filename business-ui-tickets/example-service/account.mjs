import { openDatabase, transaction } from './db.mjs';

const [id, action, ...extra] = process.argv.slice(2);
const states = {
  writer: [1, 1, 1],
  reader: [1, 1, 0],
  'no-read': [1, 0, 0],
  disabled: [0, 0, 0],
};
if (!id || !Object.hasOwn(states, action) || extra.length) throw new Error('Usage: npm run account -- ACCOUNT writer|reader|no-read|disabled');
const db = openDatabase();
try {
  transaction(db, () => {
    const result = db.prepare('UPDATE accounts SET enabled=?, can_read=?, can_transfer=? WHERE id=?').run(...states[action], id);
    if (result.changes !== 1) throw new Error('Unknown sample account');
    if (action === 'disabled') db.prepare('DELETE FROM sessions WHERE account_id=?').run(id);
  });
  console.log('Sample account permissions updated.');
} finally {
  db.close();
}
