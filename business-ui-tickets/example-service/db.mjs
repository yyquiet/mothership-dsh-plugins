import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const defaultDatabase = fileURLToPath(new URL('./.data/tickets.sqlite', import.meta.url));
const APPLICATION_ID = 0x544b5431;
export const token = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(value).digest('hex');

export function equalSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  return timingSafeEqual(Buffer.from(digest(a), 'hex'), Buffer.from(digest(b), 'hex'));
}

export function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

const dummyHash = passwordHash(token());
export function verifyPassword(password, stored = dummyHash) {
  const salt = stored.split(':')[0];
  return equalSecret(stored, passwordHash(password, salt));
}

export function transaction(db, fn, write = true) {
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path = process.env.TICKETS_DB || defaultDatabase) {
  if (path !== ':memory:') {
    // A local database may contain password hashes, sessions and protected ticket details.
    process.umask(0o077);
    if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    transaction(db, () => {
      const applicationId = db.prepare('PRAGMA application_id').get().application_id;
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (applicationId === APPLICATION_ID && version === 1) return;
      if (applicationId !== 0 || version !== 0 || db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) {
        throw new Error('Refusing to initialize or modify an unrelated database.');
      }
      db.exec(`
        PRAGMA application_id=${APPLICATION_ID};
        PRAGMA user_version=1;
        CREATE TABLE customers (id TEXT PRIMARY KEY) STRICT;
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY,
          customer_id TEXT NOT NULL REFERENCES customers(id),
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
          can_read INTEGER NOT NULL CHECK(can_read IN (0,1)),
          can_transfer INTEGER NOT NULL CHECK(can_transfer IN (0,1)),
          UNIQUE(customer_id,id)
        ) STRICT;
        CREATE TABLE sessions (
          token_hash TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES accounts(id),
          csrf_token TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE tickets (
          id TEXT PRIMARY KEY,
          customer_id TEXT NOT NULL REFERENCES customers(id),
          title TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('open','closed')),
          assignee_id TEXT NOT NULL,
          version INTEGER NOT NULL CHECK(version>0),
          FOREIGN KEY(customer_id,assignee_id) REFERENCES accounts(customer_id,id),
          UNIQUE(customer_id,id)
        ) STRICT;
        CREATE TABLE operations (
          customer_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          ticket_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          result_json TEXT NOT NULL,
          error_code TEXT,
          PRIMARY KEY(customer_id,account_id,idempotency_key),
          FOREIGN KEY(customer_id,account_id) REFERENCES accounts(customer_id,id),
          FOREIGN KEY(customer_id,ticket_id) REFERENCES tickets(customer_id,id)
        ) STRICT;
        CREATE TABLE audit (
          operation_id TEXT PRIMARY KEY,
          customer_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          ticket_id TEXT NOT NULL,
          previous_assignee_id TEXT NOT NULL,
          assignee_id TEXT NOT NULL,
          reason TEXT NOT NULL,
          previous_version INTEGER NOT NULL,
          version INTEGER NOT NULL,
          committed_at TEXT NOT NULL,
          FOREIGN KEY(customer_id,account_id,idempotency_key) REFERENCES operations(customer_id,account_id,idempotency_key),
          UNIQUE(customer_id,account_id,idempotency_key)
        ) STRICT;
      `);
    });
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function seedDatabase(db, { reset = false } = {}) {
  return transaction(db, () => {
    if (db.prepare('SELECT COUNT(*) AS count FROM customers').get().count && !reset) {
      return null;
    }
    if (reset) {
      db.exec('DELETE FROM audit; DELETE FROM operations; DELETE FROM sessions; DELETE FROM tickets; DELETE FROM accounts; DELETE FROM customers;');
    }
    db.exec("INSERT INTO customers VALUES ('customer-a'),('customer-b');");
    const insertAccount = db.prepare('INSERT INTO accounts VALUES (?,?,?,?,1,1,?)');
    const credentials = {};
    for (const [id, customer, name, writer] of [
      ['alice', 'customer-a', 'Alice', 1],
      ['bob', 'customer-a', 'Bob', 0],
      ['carol', 'customer-b', 'Carol', 1],
      ['dave', 'customer-b', 'Dave', 1],
    ]) {
      const password = randomBytes(18).toString('base64url');
      insertAccount.run(id, customer, name, passwordHash(password), writer);
      credentials[id] = password;
    }
    const insertTicket = db.prepare("INSERT INTO tickets VALUES (?,?,?,'open',?,1)");
    insertTicket.run('TKT-1001', 'customer-a', 'Sample equipment inspection', 'alice');
    insertTicket.run('TKT-1002', 'customer-a', 'Sample maintenance follow-up', 'bob');
    insertTicket.run('TKT-2001', 'customer-b', 'Sample materials review', 'carol');
    return credentials;
  });
}
