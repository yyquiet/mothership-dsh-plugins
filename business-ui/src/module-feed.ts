import type { ModuleUpdates } from './contract';
import { clone, safeKey } from './validation';

export interface ModuleManifest {
  appId: string;
  channel: string;
  revision: number;
  version: string;
  requires: { shell: string; contract: string; capabilities: string[] };
  resource: { kind: 'declarative'; path: string; sha256: string };
  rollout?: number;
  disabled?: string[];
}

export class FeedAuthorizationError extends Error {}

const envelopeLimit = 16 * 1024;
const resourceLimit = 128 * 1024;
const version = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(v);
const list = (v: unknown, valid: (item: unknown) => boolean) =>
  Array.isArray(v) && v.length <= 128 && v.every(valid) && new Set(v).size === v.length;
const exact = (v: unknown, keys: string[]) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => keys.includes(k));

function endpoint(value: string): string {
  const url = new URL(value);
  // Compare before/after URL normalization: no credentials, dot segments, escapes or query strings.
  if (url.protocol !== 'https:' || value !== url.origin + url.pathname || !/^\/(?:[\w.@~-]+\/)*[\w.@~-]+$/.test(url.pathname)) {
    throw new Error('Invalid module HTTPS endpoint');
  }
  return value;
}

function base64(value: string, size: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || value.length !== Math.ceil(size / 3) * 4) throw new Error('Invalid Ed25519 encoding');
  const binary = atob(value);
  if (binary.length !== size || btoa(binary) !== value) throw new Error('Invalid Ed25519 encoding');
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

export function validateFeed(options: ModuleUpdates): void {
  endpoint(options.manifest);
  base64(options.publicKey, 32);
  if (!safeKey(options.appId) || !safeKey(options.channel) || !version(options.shell) || !list(options.capabilities, safeKey) ||
      (options.fetch !== undefined && typeof options.fetch !== 'function')) throw new Error('Invalid module feed');
}

async function download(options: ModuleUpdates, url: string, limit: number, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const init: RequestInit = { signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };
  const response = await (options.fetch ? options.fetch(url, init) : fetch(url, init));
  const reader = response.body?.getReader();
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    if (response.redirected || (response.url && response.url !== url)) throw new Error('Unexpected module response URL');
    if (response.status === 401 || response.status === 403) throw new FeedAuthorizationError('Module access denied');
    if (response.status !== 200 || !reader) throw new Error('Module download failed');
    if (Number(response.headers.get('content-length')) > limit) throw new Error('Module size limit');
    // Never strip a BOM or substitute replacement characters: re-encoding must reproduce the downloaded bytes.
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let bytes = 0, raw = '';
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) return raw + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new Error('Module size limit');
      raw += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader?.releaseLock();
  }
}

export async function readManifest(options: ModuleUpdates, signal: AbortSignal): Promise<string> {
  return download(options, endpoint(options.manifest), envelopeLimit, signal);
}

function resourcePath(manifest: ModuleManifest): string {
  if (!version(manifest.version) || manifest.resource.path !== `releases/${manifest.version}/app.json`) throw new Error('Invalid module resource path');
  return manifest.resource.path;
}

export async function readResource(options: ModuleUpdates, manifest: ModuleManifest, signal: AbortSignal): Promise<string> {
  const url = new URL(resourcePath(manifest), endpoint(options.manifest));
  return download(options, url.href, resourceLimit, signal);
}

// Cached strings undergo the same byte limits and checks as freshly downloaded resources.
function utf8(raw: string, limit: number) {
  if (typeof raw !== 'string' || raw.length > limit || /[\uD800-\uDFFF]/u.test(raw)) throw new Error('Invalid module text');
  const bytes = new TextEncoder().encode(raw);
  if (bytes.length > limit) throw new Error('Module size limit');
  return bytes;
}

function parse(raw: string) {
  try { return JSON.parse(raw); }
  catch { throw new Error('Invalid module JSON'); }
}

export async function verifyManifest(options: ModuleUpdates, raw: string): Promise<ModuleManifest> {
  utf8(raw, envelopeLimit);
  const envelope = parse(raw);
  if (!exact(envelope, ['payload', 'signature'])) throw new Error('Invalid module envelope');
  const payload = utf8(envelope.payload, envelopeLimit);
  const signature = base64(envelope.signature, 64);
  const key = await crypto.subtle.importKey('raw', base64(options.publicKey, 32), 'Ed25519', false, ['verify']);
  if (!await crypto.subtle.verify('Ed25519', key, signature, payload)) throw new Error('Invalid module signature');

  const m: ModuleManifest = parse(envelope.payload);
  if (!exact(m, ['appId', 'channel', 'revision', 'version', 'requires', 'resource', 'rollout', 'disabled']) ||
      m.appId !== options.appId || m.channel !== options.channel || !Number.isSafeInteger(m.revision) || m.revision <= 0 ||
      !exact(m.requires, ['shell', 'contract', 'capabilities']) || !version(m.requires.shell) || !safeKey(m.requires.contract) ||
      !list(m.requires.capabilities, safeKey) || !exact(m.resource, ['kind', 'path', 'sha256']) || m.resource.kind !== 'declarative' ||
      typeof m.resource.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.resource.sha256) ||
      (m.rollout !== undefined && (!Number.isInteger(m.rollout) || m.rollout < 0 || m.rollout > 100)) ||
      (m.disabled !== undefined && !list(m.disabled, version))) throw new Error('Invalid module manifest');
  resourcePath(m);
  return m;
}

// A signed policy can revoke older versions even when this shell cannot load the new one.
export function compatible(options: ModuleUpdates, manifest: ModuleManifest): boolean {
  const { shell, contract, capabilities } = manifest.requires;
  return shell === options.shell && contract === '2.0' && capabilities.every(key => options.capabilities.includes(key));
}

export async function verifyResource(manifest: ModuleManifest, raw: string): Promise<unknown> {
  const digest = await crypto.subtle.digest('SHA-256', utf8(raw, resourceLimit));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  if (hex !== manifest.resource.sha256) throw new Error('Invalid module digest');
  const value = parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid module resource');
  return clone(value);
}
