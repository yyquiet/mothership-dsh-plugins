import type { ModuleScope, ModuleStatus, ModuleUpdates, RendererAdapter, Source, ViewDefinition } from './contract';
import { moduleCompiler } from './module-compiler';
import { compatible, FeedAuthorizationError, readManifest, readResource, validateFeed, verifyManifest, verifyResource, type ModuleManifest } from './module-feed';

interface Artifact { envelope: string; resource: string }
interface Journal {
  head?: string;
  installed: Artifact[];
  hashes: Record<string, string>;
  failed: string[];
  denied?: boolean;
  authorization?: string;
}
export interface ModuleBinding { version: string; definition: ViewDefinition }
interface Release extends ModuleBinding { artifact: Artifact; digest: string }
const bundled = 'bundled';
const empty = (): Journal => ({ installed: [], hashes: {}, failed: [] });
const encoder = new TextEncoder();
async function fingerprint(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
function scopeKey(scope: ModuleScope | null) {
  if (!scope) return null;
  const ids = [scope.workbench, scope.installation, scope.tenant, scope.account];
  return ids.every(id => typeof id === 'string' && id.trim() && id.length <= 512) ? JSON.stringify(ids) : null;
}

/** One journal per view and authorization scope. Writes replace the complete
 * bounded journal, never individual files. The lock is not held during I/O. */
class Catalog {
  private raw: string | null = null;
  private journal = empty();
  private head?: ModuleManifest;
  private releases: Release[] = [];
  private readonly quarantined = new Set<string>();
  private readonly pendingDisabled = new Map<string, number>();
  private initialized = false;
  private readonly prefix: Promise<string>;
  readonly bucket: Promise<number>;
  constructor(private options: ModuleUpdates, base: ViewDefinition, scope: string,
    private compile: (value: unknown) => ViewDefinition, private current: () => boolean,
    private revoke: (version?: string) => void, private storage: Storage) {
    const {appId, channel, manifest, publicKey, shell} = options;
    this.prefix = fingerprint(JSON.stringify([base.packageId, base.viewId, scope, appId, channel, manifest, publicKey, shell]))
      .then(key => `business-ui.modules.v1:${key}`);
    this.bucket = fingerprint(JSON.stringify([appId, channel, scope])).then(hash => {
      const bytes = atob(hash);
      return Math.floor((bytes.charCodeAt(0) * 256 + bytes.charCodeAt(1)) * 100 / 65536);
    });
  }
  get denied() { return !!this.journal.denied; }
  get revision() { return this.head?.revision ?? 0; }
  get active() { return this.denied ? undefined : this.releases.find(item => !this.blocked(item.version)); }
  private blocked(version: string, candidateRevision = 0) {
    const pending = this.pendingDisabled.get(version);
    return this.quarantined.has(version) || this.journal.failed.includes(version) ||
      (pending !== undefined && candidateRevision <= pending) || this.head?.disabled?.includes(version);
  }
  private assertCurrent() { if (!this.current()) throw Error('Expired module scope'); }
  private apply(raw: string | null, journal: Journal, head: ModuleManifest | undefined, releases: Release[]) {
    this.assertCurrent();
    const changed = this.initialized && this.journal.authorization !== journal.authorization;
    // Another tab may have missed a quota-failed revocation. Its later policy
    // alone is not proof that the old release has been rolled out again.
    if (this.pendingDisabled.size) {
      releases = releases.filter(item => !this.pendingDisabled.has(item.version));
      for (const [id, revision] of this.pendingDisabled) {
        if (head && head.revision >= revision && head.disabled?.includes(id)) this.pendingDisabled.delete(id);
      }
    }
    this.raw = raw;
    this.journal = journal;
    this.head = head;
    this.releases = releases;
    if (journal.denied || changed) this.revoke();
    else for (const version of [...journal.failed, ...head?.disabled ?? []]) this.revoke(version);
  }
  private async restore(raw: string | null) {
    if (raw === this.raw) return;
    let journal: Journal = empty();
    let head: ModuleManifest | undefined;
    const verified = new Map<string, ModuleManifest>();
    try { journal = raw ? JSON.parse(raw) : empty(); }
    catch { /* Treat malformed storage as an unverified journal. */ }
    const installed = Array.isArray(journal?.installed) ? journal.installed.slice(0, 4) : [];
    for (const candidate of [journal?.head, ...installed.map(item => item?.envelope)]) {
      if (typeof candidate !== 'string' || verified.has(candidate)) continue;
      try { verified.set(candidate, await verifyManifest(this.options, candidate)); }
      catch { /* An unverified envelope cannot authorize a binding or set the revision floor. */ }
    }
    head = journal?.head ? verified.get(journal.head) : undefined;
    const newest = Math.max(this.revision, ...Array.from(verified.values(), item => item.revision));
    if ((!head && raw !== null) || (head?.revision ?? 0) < newest || !Array.isArray(journal.installed) || journal.installed.length > 4 ||
        !Array.isArray(journal.failed) || !journal.hashes || typeof journal.hashes !== 'object' || Array.isArray(journal.hashes)) {
      // Keep the highest independently verifiable revision, but require a
      // fresh authorized download before serving anything from a damaged journal.
      let envelope = this.journal.head;
      head = this.head;
      const hashes = { ...this.journal.hashes };
      const failed = new Set(this.journal.failed);
      if (Array.isArray(journal?.failed)) for (const id of journal.failed) if (typeof id === 'string') failed.add(id);
      // Persisted digests can only constrain a subsequent signed release, never authorize one.
      if (journal?.hashes && typeof journal.hashes === 'object') {
        for (const [version, digest] of Object.entries(journal.hashes)) {
          if (!/^\d+\.\d+\.\d+$/.test(version) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) continue;
          if (hashes[version] && hashes[version] !== digest) failed.add(version);
          hashes[version] = digest;
        }
      }
      for (const [candidate, signed] of verified) {
        if (hashes[signed.version] && hashes[signed.version] !== signed.resource.sha256) failed.add(signed.version);
        hashes[signed.version] = signed.resource.sha256;
        if (signed.revision > (head?.revision ?? 0)) { head = signed; envelope = candidate; }
      }
      this.apply(raw, { ...empty(), head: envelope, hashes, failed: [...failed], denied: true, authorization: crypto.randomUUID() }, head, []);
      return;
    }
    const releases: Release[] = [];
    for (const artifact of journal.installed) {
      try {
        const manifest = verified.get(artifact?.envelope);
        if (!manifest || !compatible(this.options, manifest) ||
            manifest.resource.sha256 !== journal.hashes[manifest.version] || (manifest.rollout ?? 100) <= await this.bucket) continue;
        const value = await verifyResource(manifest, artifact.resource);
        const definition = this.compile(value);
        const pending = this.pendingDisabled.get(manifest.version);
        if (pending && manifest.revision > pending && !manifest.disabled?.includes(manifest.version)) this.pendingDisabled.delete(manifest.version);
        releases.push({ version: manifest.version, definition, digest: manifest.resource.sha256, artifact });
      } catch { /* A corrupt cached release cannot supply code or a history binding. */ }
    }
    this.apply(raw, journal, head, releases);
  }
  async locked<T>(work: (key: string) => T): Promise<T> {
    const key = await this.prefix;
    return navigator.locks.request(key, async () => {
      this.assertCurrent();
      await this.restore(this.storage.getItem(key));
      this.initialized = true;
      this.assertCurrent();
      return work(key);
    });
  }
  async matches(key: string | null) { return key === null || key === await this.prefix; }
  private commit(key: string, patch: Partial<Journal>, head = this.head, releases = this.releases, activated?: string) {
    this.assertCurrent();
    const journal = { ...this.journal, ...patch };
    const raw = JSON.stringify(journal);
    this.storage.setItem(key, raw);
    if (activated) this.pendingDisabled.delete(activated);
    this.apply(raw, journal, head, releases);
  }
  begin() { return this.locked(() => this.journal.authorization); }
  async admit(envelope: string, manifest: ModuleManifest, authorization?: string): Promise<ModuleStatus['state'] | undefined> {
    const bucket = await this.bucket;
    return this.locked(key => {
      const { revision, version, resource } = manifest;
      if (this.journal.authorization !== authorization) throw Error('Authorization changed');
      if (revision < this.revision || (revision === this.revision && envelope !== this.journal.head)) throw Error('Stale release');
      for (const pending of this.pendingDisabled.values()) if (revision < pending) throw Error('Stale release');
      const known = this.journal.hashes[version];
      if (known && known !== resource.sha256) throw Error('Changed release');
      if (revision > this.revision) {
        // Disabled releases lose access even when the quota cannot hold a new journal.
        for (const id of manifest.disabled ?? []) {
          this.pendingDisabled.set(id, revision);
          this.revoke(id);
        }
        // Only an eligible activation can bring a disabled release back, even after a quota failure.
        const retained = this.releases.filter(item => !this.pendingDisabled.has(item.version));
        this.commit(key, { head: envelope, hashes: { ...this.journal.hashes, [version]: resource.sha256 },
          installed: retained.map(item => item.artifact) }, manifest, retained);
      }
      if (manifest.rollout === 0) return 'paused';
      if (bucket >= (manifest.rollout ?? 100)) return 'excluded';
      if (!compatible(this.options, manifest)) return 'incompatible';
      if (this.blocked(version, revision)) return 'rejected';
      if (this.active?.version === version) return 'active';
    });
  }
  async activate(artifact: Artifact, manifest: ModuleManifest, value: unknown, authorization?: string) {
    const release = { version: manifest.version, digest: manifest.resource.sha256, artifact, definition: this.compile(value) };
    await this.locked(key => {
      if (this.journal.authorization !== authorization || this.journal.head !== artifact.envelope || this.blocked(release.version, manifest.revision)) throw Error('Release superseded');
      const releases = [release, ...this.releases.filter(item => item.version !== release.version)].slice(0, 4);
      this.commit(key, { installed: releases.map(item => item.artifact), denied: false }, manifest, releases, release.version);
    });
  }
  async deny() {
    await this.locked(key => {
      const patch = { denied: true, authorization: crypto.randomUUID(), installed: [] };
      try { this.commit(key, patch, this.head, []); }
      catch {
        // Storage may be full. Never keep the old resources as an offline fallback.
        this.apply(null, { ...this.journal, ...patch }, this.head, []);
        this.storage.removeItem(key);
      }
    });
  }
  async fail(version: string) {
    this.quarantined.add(version);
    this.revoke(version);
    await this.locked(key => {
      if (!this.journal.failed.includes(version)) this.commit(key, { failed: [...this.journal.failed, version] });
    });
  }
  async bind(source: Source, fresh: boolean, base: ViewDefinition): Promise<ModuleBinding | null> {
    const id = await fingerprint(JSON.stringify([source.context.sessionId, source.kind, source.id]));
    return this.locked(key => {
      if (this.denied) return null;
      const index = `${key}:pins`;
      const pins: Record<string, string> = JSON.parse(this.storage.getItem(index) ?? '{}');
      const binding = (pin: string) => pin === bundled ? { version: bundled, definition: base } :
        this.releases.find(item => !this.blocked(item.version) && `${item.version}:${item.digest}` === pin) ?? null;
      if (Object.hasOwn(pins, id)) return binding(pins[id]);
      if (!fresh) return null;
      const active = this.active;
      const pin = active ? `${active.version}:${active.digest}` : bundled;
      const keys = Object.keys(pins);
      if (keys.length >= 1024) delete pins[keys[0]];
      pins[id] = pin;
      this.storage.setItem(index, JSON.stringify(pins));
      return binding(pin);
    });
  }
}

/** One lifecycle per registration. Scope changes retire in-flight downloads,
 * card callbacks and previously authorized caches before starting a new poll. */
export class ModuleRuntime {
  private readonly options: ModuleUpdates;
  private readonly compile: (resource: unknown) => ViewDefinition;
  private accessDenied = false;
  private catalog?: Catalog;
  private scope: string | null = null;
  private stop: () => void;
  private controller?: AbortController;
  private checking?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private failures = 0;
  private due = 0;
  private state: ModuleStatus['state'] = 'bundled';
  private disposed = false;
  constructor(private base: ViewDefinition, adapter: RendererAdapter | undefined, options: ModuleUpdates,
    private revoke: (version?: string) => void) {
    validateFeed(options);
    if (options.intervalMs !== undefined && (!Number.isSafeInteger(options.intervalMs) || options.intervalMs < 1000 || options.intervalMs > 86400000)) throw Error('Invalid interval');
    this.options = Object.freeze({ ...options, capabilities: [...options.capabilities], scope: options.scope.bind(options),
      subscribe: options.subscribe.bind(options), fetch: options.fetch?.bind(options) });
    this.compile = moduleCompiler(base, options, adapter);
    this.stop = this.options.subscribe(this.reset);
    globalThis.addEventListener?.('online', this.online);
    globalThis.addEventListener?.('storage', this.changed);
    this.reset();
  }
  private getScope() {
    try { return scopeKey(this.options.scope()); } catch { return null; }
  }
  private reset = () => {
    if (this.disposed) return;
    this.retire();
    this.accessDenied = false;
    this.revoke();
    const scope = this.scope = this.getScope();
    if (!scope) { this.state = 'revoked'; return; }
    this.state = 'bundled';
    this.failures = 0;
    try {
      const catalog: Catalog = new Catalog(this.options, this.base, scope, this.compile,
        () => this.catalog === catalog && scope === this.getScope(), this.revoke, globalThis.localStorage);
      this.catalog = catalog;
      void this.check();
    } catch { this.state = 'unavailable'; }
  };
  private online = () => { void this.check(); };
  private changed = (event: StorageEvent) => {
    const catalog = this.catalog;
    if (!catalog) return;
    void catalog.matches(event.key).then(matches => {
      if (matches) return catalog.locked(() => {
        this.accessDenied = catalog.denied;
        this.state = catalog.denied ? 'revoked' : catalog.active ? 'active' : 'bundled';
      });
    }).catch(() => { if (catalog === this.catalog) this.state = 'unavailable'; });
  };
  private retire() {
    clearTimeout(this.timer);
    this.controller?.abort();
    this.catalog = undefined;
    this.checking = undefined;
  }
  dispose() {
    this.disposed = true;
    this.retire();
    globalThis.removeEventListener?.('online', this.online);
    globalThis.removeEventListener?.('storage', this.changed);
    try { this.stop(); } catch { /* A faulty shell must not prevent disposal of owned views. */ }
  }
  status = (): ModuleStatus => ({ shell: this.options.shell, version: this.catalog?.active?.version ?? null,
    revision: this.catalog?.revision ?? 0, state: this.state });
  check() {
    const catalog = this.catalog;
    if (!catalog || this.disposed) return Promise.resolve();
    if (this.checking) return this.checking;
    clearTimeout(this.timer);
    const controller = this.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const task = this.download(catalog, controller.signal).finally(() => {
      clearTimeout(timeout);
      if (catalog !== this.catalog) return;
      this.checking = undefined;
      const interval = this.options.intervalMs ?? 1800000;
      const delay = (this.failures ? Math.min(interval, 15000 * 2 ** Math.min(this.failures - 1, 8)) : interval) * (1 + Math.random() / 5);
      this.due = Date.now() + delay;
      this.timer = setTimeout(this.online, delay);
    });
    this.checking = task;
    return task;
  }
  private async download(catalog: Catalog, signal: AbortSignal) {
    try {
      const authorization = await catalog.begin();
      const envelope = await readManifest(this.options, signal);
      const manifest = await verifyManifest(this.options, envelope);
      signal.throwIfAborted();
      const status = await catalog.admit(envelope, manifest, authorization);
      if (!status) {
        const resource = await readResource(this.options, manifest, signal);
        const value = await verifyResource(manifest, resource);
        signal.throwIfAborted();
        await catalog.activate({envelope, resource}, manifest, value, authorization);
      }
      if (catalog !== this.catalog) return;
      this.accessDenied = catalog.denied;
      this.state = this.accessDenied ? 'revoked' : status ?? 'active';
      this.failures = 0;
    } catch (error) {
      if (catalog !== this.catalog) return;
      this.failures++;
      if (error instanceof FeedAuthorizationError) {
        this.accessDenied = true;
        this.state = 'revoked';
        this.revoke();
        try { await catalog.deny(); } catch { /* Keep denying access and retry on the next poll. */ }
      } else this.state = catalog.denied ? 'revoked' : 'rejected';
    }
  }
  async bind(source: Source, fresh: boolean) {
    if (this.disposed || !this.scope || this.scope !== this.getScope() || this.accessDenied) return null;
    const catalog = this.catalog;
    if (catalog && Date.now() >= this.due) void this.check();
    try {
      if (catalog) {
        const binding = await catalog.bind(source, fresh, this.base);
        if (catalog !== this.catalog || this.accessDenied || this.scope !== this.getScope()) return null;
        if (binding && binding.version !== bundled && this.state === 'bundled') this.state = 'active';
        return binding;
      }
    } catch { if (catalog === this.catalog) this.state = 'unavailable'; }
    return fresh && !this.disposed && !this.accessDenied && catalog === this.catalog && !catalog?.denied && this.scope === this.getScope()
      ? {version: bundled, definition: this.base} : null;
  }
  failed(version: string) {
    const catalog = this.catalog;
    if (catalog && version !== bundled) {
      this.state = 'rollback';
      void catalog.fail(version).catch(() => { if (catalog === this.catalog) this.state = 'unavailable'; });
    }
  }
}
