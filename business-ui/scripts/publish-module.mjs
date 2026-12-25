import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateTrustedConfiguration } from '../src/openui-trusted.ts';
import { parseArgs } from 'node:util';

const usage = `node scripts/publish-module.mjs keygen --key "$HOME/.config/bui-release/tickets.pem"
node scripts/publish-module.mjs publish --key "$HOME/.config/bui-release/tickets.pem" --out "$HOME/bui-release/public" --app tickets --channel stable \\
  --shell 1.0.0 --version 1.2.0 --revision 42 [--input app.json] [--capabilities read,filter] [--rollout 20] [--disabled 1.1.0,1.1.1]

Keep the private key outside the served directory. keygen prints the base64 public key.
Use a separate output directory per app/channel. Each revision replaces the entire policy.
Omit --input to point at an existing version (pause with --rollout 0, resume or roll back).`;

const blocked = new Set(['__proto__', 'prototype', 'constructor']);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_.:@/-]{1,160}$/.test(value) && !blocked.has(value);
const version = value => value.length <= 64 && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(value);

function list(value, valid) {
  const items = value === undefined ? [] : value.split(',');
  if (items.length > 128 || !items.every(valid) || new Set(items).size !== items.length) throw new Error('Invalid or duplicate list entries');
  return items;
}

function keygen(file) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  console.log(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'));
}

function checkResource(value, depth = 0) {
  if (depth > 32 || (typeof value === 'number' && !Number.isFinite(value))) throw new Error('Invalid resource JSON');
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    if (blocked.has(key)) throw new Error('Unsafe resource key');
    checkResource(item, depth + 1);
  }
}

function readBytes(path, limit) {
  const file = lstatSync(path);
  if (!file.isFile() || file.size > limit) throw new Error(`Expected a regular file <= ${limit} bytes: ${path}`);
  return readFileSync(path);
}

function publish(args) {
  const { app: appId, channel, shell, version: target } = args;
  const revision = Number(args.revision);
  const rollout = Number(args.rollout ?? '100');
  if (!identifier(appId) || !identifier(channel) || !version(shell) || !version(target)) throw new Error('Invalid app, channel, shell or version');
  if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('Expected a positive integer revision');
  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100 || args.rollout?.trim() === '') throw new Error('Expected rollout 0..100');
  const capabilities = list(args.capabilities, identifier);
  const disabled = list(args.disabled, version);

  mkdirSync(args.out, { recursive: true });
  const root = realpathSync(args.out);
  const keyFile = realpathSync(args.key);
  // Check each prefix: an alias may enter the served tree and a nested link leave it again.
  for (let path = resolve(args.key); ; path = dirname(path)) {
    const rel = relative(root, realpathSync(path));
    if (rel !== '..' && !isAbsolute(rel) && !rel.startsWith(`..${sep}`)) throw new Error('Private key must be outside the output directory');
    if (path === dirname(path)) break;
  }
  const key = createPrivateKey(readFileSync(keyFile));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 private key');

  // Use SQLite's OS file lock, not a PID or a marker that can outlive its owner.
  // The empty lock file contains no release data and is never renamed or removed.
  const lockFile = join(root, '.publish.sqlite');
  const existingLock = lstatSync(lockFile, { throwIfNoEntry: false });
  if (existingLock && !existingLock.isFile()) throw new Error('Expected a local lock file');
  const lock = new DatabaseSync(lockFile);
  let stage;
  try {
    lock.exec('BEGIN EXCLUSIVE');
    stage = mkdtempSync(join(root, '.publishing-'));
    const pointer = join(root, 'manifest.json');
    let previous;
    if (lstatSync(pointer, { throwIfNoEntry: false })) {
      const { payload, signature } = JSON.parse(readBytes(pointer, 16 * 1024).toString('utf8'));
      if (!verify(null, Buffer.from(payload), createPublicKey(key), Buffer.from(signature, 'base64'))) throw new Error('Invalid current manifest signature');
      previous = JSON.parse(payload);
      if (previous.appId !== appId || previous.channel !== channel) throw new Error('Output belongs to another app/channel');
      if (!Number.isSafeInteger(previous.revision) || previous.revision >= revision) throw new Error('Revision must increase');
    }

    const path = `releases/${target}/app.json`;
    const destination = join(root, path);
    for (const dir of [join(root, 'releases'), dirname(destination)]) {
      const existing = lstatSync(dir, { throwIfNoEntry: false });
      if (!existing) mkdirSync(dir);
      else if (!existing.isDirectory()) throw new Error('Expected a local release directory');
    }
    const exists = lstatSync(destination, { throwIfNoEntry: false });
    if (!exists && !args.input) throw new Error('New versions require --input');
    const bytes = readBytes(args.input ?? destination, 128 * 1024);
    if (exists && args.input && !bytes.equals(readBytes(destination, 128 * 1024))) throw new Error('Published versions are immutable');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
    checkResource(value);
    const local = Array.isArray(value?.parts) && Object.keys(value).length === 1 && value.parts.length > 0 &&
      value.parts.length <= 32 && value.parts.every(identifier) && new Set(value.parts).size === value.parts.length;
    if (!local && !(validateTrustedConfiguration(value) && identifier(value.view) && identifier(value.source) &&
        value.actions.every(item => identifier(item.action)))) throw new Error('Expected a configuration or local parts');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (previous?.version === target && previous.resource.sha256 !== sha256) throw new Error('Published versions are immutable');
    const payload = JSON.stringify({ appId, channel, revision, version: target, requires: { shell, contract: '2.0', capabilities },
      resource: { kind: 'declarative', path, sha256 }, rollout, disabled });
    const signature = sign(null, Buffer.from(payload), key).toString('base64');
    const envelope = JSON.stringify({ payload, signature });
    if (Buffer.byteLength(envelope) > 16 * 1024) throw new Error('Manifest exceeds 16 KiB');
    writeFileSync(join(stage, 'manifest.json'), envelope);
    if (!exists) {
      writeFileSync(join(stage, 'app.json'), bytes);
      renameSync(join(stage, 'app.json'), destination);
    }
    renameSync(join(stage, 'manifest.json'), pointer);
    console.log(`${appId}/${channel} revision ${revision}: ${path} (${rollout}%)`);
  } finally {
    lock.close();
    if (stage) rmSync(stage, { recursive: true, force: true });
  }
}

function main([command, ...args]) {
  if (command === '--help') return console.log(usage);
  if (command !== 'keygen' && command !== 'publish') throw new Error(usage);
  const required = command === 'keygen' ? ['key'] : ['key', 'out', 'app', 'channel', 'shell', 'version', 'revision'];
  const names = command === 'keygen' ? required : [...required, 'input', 'capabilities', 'rollout', 'disabled'];
  const { values } = parseArgs({ args, options: Object.fromEntries(names.map(name => [name, { type: 'string' }])) });
  for (const name of required) if (!values[name]) throw new Error(`Missing --${name}\n${usage}`);
  if (command === 'keygen') keygen(values.key);
  else publish(values);
}

try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
