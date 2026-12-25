import type { ActionResult, BusinessControls, Confirmation, ConfirmationRef, ContextIdentity, Data, EngineAPI, Identity, JSONValue, RendererAdapter, Snapshot, Source, Status, ViewDefinition } from './contract';
import { checkConfiguredFields, componentOf, immutable, safeField, safeKey, safePath, validateConfiguration } from './validation';
import { ModuleRuntime, type ModuleBinding } from './module-runtime';

const MAX_AGE = 60000;
const REFRESH_AGE = 45000;
const STORAGE_PREFIX = 'business-ui.pending.v1:';
export type Position = 'inline' | 'sidebar' | 'fullscreen';
export type StorageFace = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Use one source key for acquisition, confirmation and rendering. Object
// property order can change on a remount without changing the binding.
export function sourceKey(source: Source) {
  return JSON.stringify(source, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}
const contextTuple = (c: ContextIdentity) => [c.sessionId, c.workspaceId ?? '', c.agentId ?? '', c.workbenchId ?? '', c.accountId ?? '', c.customerId ?? ''];
const sameIdentity = (a?: Identity, b?: Identity) => !!a && !!b &&
  a.customerId === b.customerId && a.accountId === b.accountId && a.sessionId === b.sessionId;
const keyOf = (def: ViewDefinition) => JSON.stringify([def.packageId, def.viewId]);
const sessionKey = (def: ViewDefinition, source: Source, ...scope: string[]) => JSON.stringify([keyOf(def), contextTuple(source.context), source.kind, source.id, ...scope]);
// One occurrence can point at different objects over time. Keep their receipts
// separate without persisting the object ID or tying recovery to its version.
async function receiptKey(def: ViewDefinition, source: Source, target: string) {
  const bytes = new TextEncoder().encode(JSON.stringify(target));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return sessionKey(def, source, btoa(String.fromCharCode(...new Uint8Array(digest))));
}
const safeIdentity = (i: Identity | undefined) => !!i && typeof i.accountId === 'string' && !!i.accountId && typeof i.customerId === 'string' && !!i.customerId && (i.sessionId === undefined || typeof i.sessionId === 'string');
const validTarget = (s: Snapshot) => typeof s.target === 'string' && s.target.length > 0 && (typeof s.version === 'string' || (typeof s.version === 'number' && Number.isFinite(s.version)));
const resultStatuses = new Set(['success', 'rejected', 'conflict', 'unknown', 'unauthorized']);
function bounded<T>(work: () => Promise<T>, controller: AbortController, timeout: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('Request aborted'));
    const timer = setTimeout(() => controller.abort(), timeout);
    controller.signal.addEventListener('abort', abort, {once:true});
    const cleanup = () => { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', cleanup); };
    controller.signal.addEventListener('abort', cleanup, {once:true});
    try { Promise.resolve(work()).then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); }); }
    catch (error) { cleanup(); reject(error); }
  });
}
const publicMessage: Record<ActionResult['status'], string> = {
  success: '操作成功。', rejected: '操作被拒绝，请核对数据与权限。', conflict: '业务版本已变化，请刷新后重新确认。',
  unknown: '结果尚未确定。请核对原操作结果，不要重复提交。', unauthorized: '业务授权失效，请重新登录或查询。',
};
export interface Registration { def: ViewDefinition; adapter?: RendererAdapter; modules?: ModuleRuntime; live: boolean; instances: Map<string, Instance> }
type FinalStatus = 'success' | 'conflict' | 'rejected';
interface ActionOutcome { target: string; identity: Identity; status: FinalStatus; failedRead?: boolean }
function changedOwner(outcome: ActionOutcome, snapshot: Snapshot) {
  return (snapshot?.target !== undefined && outcome.target !== snapshot.target) ||
    (snapshot?.identity && !sameIdentity(outcome.identity, snapshot.identity));
}
const refreshFailure: Record<FinalStatus, string> = {
  success: '操作已成功，最新数据加载失败，请重新查询。',
  conflict: '业务版本已变化，最新数据加载失败，请重新查询。',
  rejected: '操作被拒绝，最新数据加载失败，请重新查询。',
};
interface PendingRecord { identity: Identity; actionId: string; idempotencyKey: string }
interface Pending { confirmation: Confirmation; title: string; lines: string[] }
export interface PositionHost {
  controls?: BusinessControls;
  openSidebar(instance: Instance): boolean;
  closeSidebar(instance?: Instance): void;
}

// Session and placement changes belong to the engine. Edits, loads and ownership
// changes belong only to the instance and its mounted surfaces.
class RevisionStore {
  protected readonly listeners = new Set<() => void>();
  private revision = 0;
  getRevision = () => this.revision;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  notify() { this.revision++; for (const f of [...this.listeners]) f(); }
}

export class Engine extends RevisionStore {
  readonly registrations = new Map<string, Registration>();
  readonly renderers = new Map<string, RendererAdapter>();
  session: string | undefined;
  private children: ReadonlySet<string> = new Set();
  // A live event may render repeatedly across view disposal or identity changes.
  // A missing historical pin must never turn a remount into a fresh delivery.
  private readonly consumed = new Set<string>();
  expanded: Instance | null = null;
  private expansionRevision = 0;
  host: PositionHost | undefined;
  private live = true;
  constructor(readonly storage?: StorageFace, readonly clock = () => Date.now(), readonly newKey: () => string = () => crypto.randomUUID()) { super(); }
  hasSession(id: string) {
    return !!this.session && (id === this.session || this.children.has(id));
  }
  setSession(session?: string, children: ReadonlySet<string> = new Set()) {
    const navigated = session !== this.session;
    if (!navigated && children.size === this.children.size && [...children].every(id => this.children.has(id))) return;
    if (navigated) this.consumed.clear();
    this.session = session;
    this.children = children;
    // Parent navigation revokes every binding, even when promoting a child to main.
    // Closing one child tab leaves the other panes' drafts and confirmations alone.
    for (const reg of this.registrations.values()) {
      for (const [key, instance] of reg.instances) {
        if (!navigated && this.hasSession(instance.source.context.sessionId)) continue;
        reg.instances.delete(key);
        instance.dispose(false);
      }
    }
    // Receipt keys remain scoped to their original session until re-authorized.
    this.notify();
  }
  registerRenderer(adapter: RendererAdapter): (() => void) | null {
    if (!this.live || !safeKey(adapter?.id) || adapter.id === 'native' || adapter.version !== '1.0' || !adapter.component || this.renderers.has(adapter.id)) return null;
    if (adapter.validateConfiguration !== undefined && typeof adapter.validateConfiguration !== 'function') return null;
    const item = Object.freeze({
      id: adapter.id, version: adapter.version, component: componentOf(adapter, 'component'),
      validateConfiguration: adapter.validateConfiguration?.bind(adapter),
    });
    this.renderers.set(item.id, item);
    return () => {
      if (this.renderers.get(item.id) !== item) return;
      for (const reg of [...this.registrations.values()]) if (reg.adapter === item) this.remove(reg);
      this.renderers.delete(item.id);
      this.notify();
    };
  }
  register(definition: ViewDefinition): Registration | null {
    try {
      if (!this.live || !safeKey(definition.packageId) || !safeKey(definition.viewId) || definition.contractVersion !== '1.0' ||
          typeof definition.title !== 'string' || !definition.title || !Array.isArray(definition.sourceKinds) || !definition.sourceKinds.length || !definition.sourceKinds.every(safeKey) ||
          typeof definition.validateSource !== 'function' || typeof definition.load !== 'function' || typeof definition.validateSnapshot !== 'function' || definition.renderer?.version !== '1.0' ||
          this.registrations.has(keyOf(definition))) return null;
      if (definition.readablePaths && (!Array.isArray(definition.readablePaths) || !definition.readablePaths.every(safePath))) return null;
      const actions = Object.fromEntries(Object.entries(definition.actions ?? {}).map(([id, action]) => {
        if (!safeKey(id) || !Array.isArray(action.fields) || !action.fields.every(safeField) || new Set(action.fields).size !== action.fields.length ||
            typeof action.validate !== 'function' || typeof action.describe !== 'function' || typeof action.submit !== 'function' || (action.recover !== undefined && typeof action.recover !== 'function')) throw new Error('Invalid action');
        return [id, Object.freeze({
          fields: Object.freeze([...action.fields]), validate: action.validate.bind(action),
          describe: action.describe.bind(action), submit: action.submit.bind(action), recover: action.recover?.bind(action),
        })];
      })) as ViewDefinition['actions'];
      if (definition.presentationOnly && (definition.renderer.id !== 'native' || Object.keys(actions ?? {}).length || definition.autoLoad === false)) return null;
      const def = Object.freeze({
        packageId: definition.packageId, viewId: definition.viewId, contractVersion: definition.contractVersion, title: definition.title,
        renderer: immutable(definition.renderer), sourceKinds: immutable(definition.sourceKinds),
        validateSource: definition.validateSource.bind(definition), load: definition.load.bind(definition),
        validateSnapshot: definition.validateSnapshot.bind(definition), autoLoad: definition.autoLoad,
        ownLoadControl: definition.ownLoadControl, presentationOnly: definition.presentationOnly,
        component: componentOf(definition, 'component'), accessPanel: componentOf(definition, 'accessPanel'),
        fieldLayout: componentOf(definition, 'fieldLayout'), actions: Object.freeze(actions),
        readablePaths: immutable(definition.readablePaths ?? []), configuration: definition.configuration ? immutable(definition.configuration) : undefined,
      });
      const adapter = def.renderer.id === 'native' ? undefined : this.renderers.get(def.renderer.id);
      if (def.renderer.id === 'native' ? !def.component || (def.configuration && !validateConfiguration(def)) :
          !adapter || adapter.version !== def.renderer.version || !validateConfiguration(def) || (adapter.validateConfiguration && !adapter.validateConfiguration(def.configuration!))) return null;
      const reg: Registration = { def, adapter, live: true, instances: new Map() };
      if (definition.updates) reg.modules = new ModuleRuntime(def, adapter, definition.updates, version => {
        for (const instance of reg.instances.values()) {
          if (!version || instance.module?.version === version) instance.blockModule();
        }
      });
      this.registrations.set(keyOf(def), reg);
      return reg;
    } catch { return null; }
  }
  acquire(reg: Registration, raw: Source, fresh = false): Instance | null {
    try {
      if (!this.live || !reg.live || !raw || !safeKey(raw.kind) || !reg.def.sourceKinds.includes(raw.kind) || typeof raw.id !== 'string' || !raw.id || raw.id.length > 512 ||
          !raw.context || !this.hasSession(raw.context.sessionId) || (raw.context.sessionId !== this.session && raw.writable === true) ||
          (reg.def.configuration && reg.def.configuration.source !== raw.kind)) return null;
      const source = immutable(raw);
      if (!contextTuple(source.context).every(value => typeof value === 'string' && value.length <= 512) || !reg.def.validateSource(source)) return null;
      const key = sessionKey(reg.def, source);
      const existing = reg.instances.get(key);
      if (existing) { existing.updateSource(source); return existing; }
      // Retire authorization and callbacks, not the old context's unresolved write.
      for (const [previousKey, previous] of reg.instances) {
        if (previous.source.kind === source.kind && previous.source.id === source.id && previous.source.context.sessionId === source.context.sessionId) {
          previous.dispose(false); reg.instances.delete(previousKey);
        }
      }
      const instance = new Instance(this, reg, source, key);
      reg.instances.set(key, instance);
      if (reg.modules) {
        const event = JSON.stringify([keyOf(reg.def), source.context.sessionId, source.kind, source.id]);
        const initial = fresh && !this.consumed.has(event);
        this.consumed.add(event);
        void instance.bindModule(reg.modules, initial);
      } else if (reg.def.autoLoad !== false) void instance.refresh();
      return instance;
    } catch { return null; }
  }
  revalidate() {
    for (const reg of this.registrations.values()) {
      for (const instance of reg.instances.values()) instance.revalidate();
    }
  }
  invalidate(reg: Registration, preservePending = false) {
    if (!reg.live) return;
    for (const instance of reg.instances.values()) instance.invalidate(preservePending);
    if (!preservePending) this.clearStored(key => key[0] === keyOf(reg.def));
    this.notify();
  }
  remove(reg: Registration, clearStorage = false) {
    if (!reg.live) return;
    reg.live = false;
    reg.modules?.dispose();
    for (const instance of reg.instances.values()) instance.dispose(clearStorage);
    reg.instances.clear();
    if (clearStorage) this.clearStored(key => key[0] === keyOf(reg.def));
    this.registrations.delete(keyOf(reg.def));
    this.notify();
  }
  release(reg: Registration, source: Source) {
    const key = sessionKey(reg.def, source);
    reg.instances.get(key)?.dispose(false);
    reg.instances.delete(key);
    this.notify();
  }
  clearStored(predicate: (key: [string, string[], string, string]) => boolean) {
    try {
      if (!this.storage) return;
      for (let n = this.storage.length - 1; n >= 0; n--) {
        const name = this.storage.key(n);
        if (!name?.startsWith(STORAGE_PREFIX)) continue;
        try { if (predicate(JSON.parse(name.slice(STORAGE_PREFIX.length)))) this.storage.removeItem(name); } catch { /* malformed local entry */ }
      }
    } catch { /* storage unavailable */ }
  }
  expand(instance: Instance, position: Exclude<Position, 'inline'>): boolean {
    if (!instance.active || instance.engine !== this || (position === 'sidebar' && instance.source.context.sessionId !== this.session)) return false;
    if (this.expanded && this.expanded !== instance) { this.expanded.cancel(); this.closeExpanded(false); }
    if (position === 'sidebar' && !this.host?.openSidebar(instance)) return false;
    if (position === 'fullscreen') instance.returnPosition = instance.position === 'sidebar' ? 'sidebar' : 'inline';
    instance.position = position;
    this.expanded = instance;
    this.expansionRevision++;
    this.notify();
    return true;
  }
  bindHostHandoff(instance: Instance, allowed: () => boolean) {
    // Even returning to the same position after opening another view retires this callback.
    const revision = this.expansionRevision;
    return async (open: () => boolean | Promise<boolean>) => {
      if (this.expansionRevision !== revision || !allowed()) return false;
      const result = open();
      // Opening a child tab may synchronously change session membership without
      // replacing this surface. Only changes of expansion invalidate the handoff.
      const opened = typeof result === 'boolean' ? result : await result;
      if (opened && this.expanded === instance && this.expansionRevision === revision && allowed()) this.closeExpanded(false);
      return opened;
    };
  }
  back(instance: Instance) {
    if (this.expanded !== instance) return;
    if (instance.position === 'fullscreen' && instance.returnPosition === 'sidebar' && this.host?.openSidebar(instance)) {
      instance.position = 'sidebar'; this.expansionRevision++; this.notify(); return;
    }
    this.closeExpanded(true);
  }
  closeExpanded(focus: boolean, closeHost = true) {
    const old = this.expanded;
    if (!old) return;
    this.expanded = null;
    this.expansionRevision++;
    old.position = 'inline'; old.returnPosition = 'inline';
    if (closeHost) this.host?.closeSidebar(old);
    this.notify();
    if (focus) old.restoreFocus?.();
  }
  tick() { for (const reg of this.registrations.values()) for (const instance of reg.instances.values()) instance.tick(); }
  dispose() {
    if (!this.live) return;
    this.live = false;
    this.closeExpanded(false);
    for (const reg of [...this.registrations.values()]) this.remove(reg);
    this.renderers.clear(); this.listeners.clear();
  }
}

export class Instance extends RevisionStore {
  live = true;
  generation = 0;
  snapshot: Snapshot | null = null;
  draft: Data = {};
  state: Data = {};
  status: Status = 'idle';
  message = '';
  position: Position = 'inline';
  returnPosition: Position = 'inline';
  pending: Pending | null = null;
  private occurrences = new Map<symbol, () => void>();
  inViewport = true;
  get inlineOwner() { return this.occurrences.keys().next().value; }
  get restoreFocus() { return this.occurrences.values().next().value; }
  attachInline(token: symbol, restore: () => void, viewport?: {readonly current: boolean}) {
    this.occurrences.set(token, restore);
    this.notify();
    return () => {
      this.occurrences.delete(token);
      if (!this.occurrences.size) {
        this.inViewport = false;
        // A layout swap can reattach the same Card in this commit. Losing the
        // last binding in a still-mounted transcript revokes even an expanded view.
        if (viewport && !this.def.presentationOnly) queueMicrotask(() => {
          if (viewport.current && this.active && !this.occurrences.size) this.engine.release(this.registration, this.source);
        });
      }
      this.notify();
    };
  }
  private get visible() {
    return (this.position !== 'inline' || this.inViewport) &&
      (typeof document === 'undefined' || document.visibilityState !== 'hidden');
  }
  private request?: AbortController;
  private operation?: AbortController;
  // Bound to this source's lifetime. Rebinding clears it, replacement reads
  // inherit it, and a failed read retains no details beyond the receipt scope.
  private outcome?: ActionOutcome;
  get failedAfterAction() { return this.status === 'error' && !!this.outcome; }
  private record: PendingRecord | null = null;
  private recordKey?: string;
  private refreshAt = Infinity;
  private expires = Infinity;
  revalidating = false;
  private readonly fields: Set<string>;
  private readonly actionBearing: boolean;
  constructor(readonly engine: Engine, readonly registration: Registration, public source: Source, readonly key: string) {
    super();
    const actions = Object.values(registration.def.actions ?? {});
    this.actionBearing = actions.length > 0;
    this.fields = new Set(actions.flatMap(action => action.fields));
  }
  module?: ModuleBinding;
  moduleBlocked = false;
  get def() { return this.module?.definition ?? this.registration.def; }
  async bindModule(runtime: ModuleRuntime, fresh: boolean) {
    const binding = await runtime.bind(this.source, fresh);
    if (!this.active || this.moduleBlocked) return;
    if (!binding) { this.blockModule(); return; }
    this.module = binding;
    // Source replacement also advances generation, but still needs its initial read.
    if (this.status !== 'unauthorized' && this.def.autoLoad !== false) await this.refresh();
    else this.notify();
  }
  blockModule() {
    if (this.moduleBlocked) return;
    this.moduleBlocked = true;
    this.invalidate(true);
    this.module = undefined;
    this.notify();
  }
  get active() { return this.live && this.registration.live && this.engine.hasSession(this.source.context.sessionId); }
  get writable() {
    return this.active && !this.moduleBlocked && this.status !== 'loading' && !this.revalidating && this.source.writable === true &&
      !!this.snapshot && this.engine.clock() < this.expires && (!this.actionBearing || !!this.recordKey) &&
      !this.record && !this.operation && !this.outcome;
  }
  get refreshing() { return !!this.request; }
  get hasUncertainOperation() { return !!this.record && !!this.recordKey; }
  updateSource(source: Source) {
    if (sourceKey(source) === sourceKey(this.source)) return;
    this.source = source;
    this.cancel();
    if (this.record || this.operation) { this.operation?.abort(); this.operation = undefined; this.clearContent(); this.status = 'unknown'; this.message = publicMessage.unknown; this.notify(); return; }
    this.clearContent();
    if (this.def.autoLoad !== false) void this.refresh(); else { this.status = 'idle'; this.notify(); }
  }
  setState(patch: Data) {
    if (!this.active) return;
    try { this.state = immutable({ ...this.state, ...immutable(patch) }); this.notify(); } catch { /* reject non-data patch */ }
  }
  setField(name: string, value: JSONValue) {
    if (!this.writable || !this.fields.has(name)) return;
    try {
      const next = immutable(value);
      if (Object.hasOwn(this.draft, name) && eq(this.draft[name], next)) return;
      this.draft = immutable({ ...this.draft, [name]: next });
      this.cancel(); this.notify();
    } catch { /* reject non-data input */ }
  }
  private clearSnapshot() {
    if (!this.def.presentationOnly) this.generation++;
    this.snapshot = null; this.state = {}; this.draft = {}; this.pending = null;
    this.expires = Infinity; this.refreshAt = Infinity;
  }
  private clearContent() {
    this.clearSnapshot();
    this.request?.abort(); this.request = undefined;
    this.revalidating = false;
    this.outcome = undefined;
    this.message = '';
  }
  private readRecord(snapshot: Snapshot, key: string): PendingRecord | 'foreign' | null {
    const storage = this.engine.storage;
    if (!storage) throw new Error('Storage disabled');
    // Only a successful lookup can establish absence. An unreadable receipt
    // must never be overwritten with a fresh idempotency key.
    const item = storage.getItem(STORAGE_PREFIX + key);
    if (item === null) return null;
    const r = JSON.parse(item) as PendingRecord;
    if (!safeIdentity(r.identity)) throw new Error('Invalid receipt identity');
    // A delayed load cannot determine which login came first. Only explicit
    // invalidation or the matching operation may delete a receipt.
    if (!sameIdentity(r.identity, snapshot.identity)) return 'foreign';
    if (!safeKey(r.actionId) || !Object.hasOwn(this.def.actions!, r.actionId) || typeof r.idempotencyKey !== 'string' || !r.idempotencyKey) throw new Error('Invalid receipt');
    return immutable(r);
  }
  private restoreRecord(snapshot: Snapshot, key: string, confirming: boolean) {
    // An older, unbound receipt cannot safely be queried against any object.
    const unbound = this.readRecord(snapshot, this.key);
    const saved = unbound ?? this.readRecord(snapshot, key);
    if (saved === 'foreign') {
      this.record = null;
      this.recordKey = undefined;
      if (confirming) throw new Error('Receipt owner changed');
      this.snapshot = Object.freeze({...snapshot, allowedActions: immutable<string[]>([])});
      this.status = 'ready';
      this.message = '登录身份已变化，暂时只能查看。请核对原操作结果后重新登录。';
      return true;
    }
    this.record = saved;
    this.recordKey = unbound ? undefined : key;
    if (!this.record) return false;
    this.pending = null;
    this.status = 'unknown';
    this.message = unbound ? '旧操作缺少目标标识，请在业务系统核对结果，不要重复提交。' : publicMessage.unknown;
    return true;
  }
  private removeRecord() {
    const record = this.record;
    this.record = null;
    const storage = this.engine.storage;
    if (!record || !storage) return;
    const key = STORAGE_PREFIX + (this.recordKey ?? this.key);
    try {
      // A late result must not erase another mount's newer operation.
      const saved = storage.getItem(key);
      if (saved && eq(JSON.parse(saved), record)) storage.removeItem(key);
    } catch { /* retain the stored receipt for later reconciliation */ }
  }
  async refresh(background = false): Promise<void> {
    if (!this.active || this.operation || (this.registration.modules && !this.module)) return;
    this.request?.abort();
    const request = new AbortController(); this.request = request;
    const was = this.snapshot;
    if (!background) { this.cancel(); this.status = 'loading'; this.message = ''; }
    this.refreshAt = Infinity; this.notify();
    try {
      const raw = await bounded(() => this.def.load({ source: this.source, signal: request.signal, state: this.state }), request, 20000);
      if (!this.active || this.request !== request || request.signal.aborted) return;
      // A different owner invalidates a receipt even when the payload is too
      // large to copy or later fails validation. Only the validated copy can display it.
      if (this.outcome && changedOwner(this.outcome, raw)) this.outcome = undefined;
      const next = immutable(raw);
      if (this.outcome && changedOwner(this.outcome, next)) this.outcome = undefined;
      if (!next || !next.data || Array.isArray(next.data) || typeof next.data !== 'object' || !this.def.validateSnapshot(next)) throw new Error('Invalid snapshot');
      const mayWrite = this.source.writable === true && this.actionBearing;
      if (mayWrite && (!safeIdentity(next.identity) || !validTarget(next) || !Number.isFinite(next.expiresAt) || next.allowedActions === undefined)) throw new Error('Unbound action snapshot');
      if (next.allowedActions !== undefined && (!Array.isArray(next.allowedActions) || !next.allowedActions.every(id => typeof id === 'string' && Object.hasOwn(this.def.actions!, id)))) throw new Error('Invalid action list');
      let key = this.recordKey;
      if (!mayWrite) {
        this.record = null;
        this.recordKey = key = undefined;
      } else if (!key || next.target !== was?.target) {
        key = await receiptKey(this.def, this.source, next.target!);
        if (!this.active || this.request !== request || request.signal.aborted) return;
      }
      if (next.expiresAt !== undefined && (!Number.isFinite(next.expiresAt) || next.expiresAt <= this.engine.clock())) throw new Error('Expired snapshot');
      if (next.identity !== undefined && (!safeIdentity(next.identity) || (this.source.context.accountId !== undefined && next.identity.accountId !== this.source.context.accountId) || (this.source.context.customerId !== undefined && next.identity.customerId !== this.source.context.customerId))) throw new Error('Account mismatch');
      if (was && sameIdentity(was.identity, next.identity) && was.target === next.target && typeof was.version === 'number' && typeof next.version === 'number' && next.version < was.version) throw new Error('Stale object version');
      const confirming = !!this.pending;
      if (was && ((was.identity || next.identity) && !sameIdentity(was.identity, next.identity) || was.target !== next.target)) {
        this.generation++; this.state = {}; this.draft = {}; this.pending = null;
      }
      if (was && (was.version !== next.version || !eq(was.data, next.data) || !eq(was.allowedActions, next.allowedActions))) { this.generation++; this.pending = null; }
      this.revalidating = false;
      this.snapshot = next;
      this.expires = next.expiresAt === undefined ? Infinity : Math.min(next.expiresAt, this.engine.clock() + MAX_AGE);
      this.refreshAt = this.expires === Infinity ? Infinity : Math.max(this.engine.clock() + 1000, Math.min(this.engine.clock() + REFRESH_AGE, this.expires - 5000));
      if (!key || !this.restoreRecord(next, key, confirming)) {
        this.status = this.pending ? 'confirming' : 'ready';
        this.message = '';
        if (confirming && !this.pending) this.message = '业务数据或权限已变化，请重新核对后确认。';
        else if (this.status === 'ready' && this.outcome && !this.outcome.failedRead) {
          this.status = this.outcome.status;
          this.message = publicMessage[this.status];
        }
      }
      this.outcome = undefined;
    } catch {
      if (!this.active || this.request !== request) return;
      // Any failed authorization/refresh is treated conservatively as inaccessible.
      const outcome = this.outcome;
      this.clearContent();
      if (outcome) this.outcome = { ...outcome, failedRead:true };
      this.status = this.record ? 'unknown' : 'error';
      this.message = this.record ? publicMessage.unknown : outcome ? refreshFailure[outcome.status] : '数据不可用，请重新查询。';
    }
    if (this.request === request) this.request = undefined;
    if (this.active) this.notify();
  }
  revalidate() {
    // Login and post-action reads may still be in flight without a snapshot.
    // On resume only a fresh authorized read may restore the business view.
    const readingBusinessData = !!this.request && !this.def.presentationOnly;
    if (!this.active || (!readingBusinessData && (!this.snapshot || this.expires === Infinity))) return;
    if (!this.visible && !this.operation && !this.outcome) {
      this.clearContent(); this.status = this.record ? 'unknown' : 'idle'; this.message = ''; this.notify();
      return;
    }
    // Do not render protected data on resume until a fresh authorized read succeeds.
    this.revalidating = true;
    this.generation++;
    this.cancel();
    if (this.operation) this.notify();
    else void this.refresh(true);
  }
  tick() {
    if (!this.active) return;
    const now = this.engine.clock();
    if (now >= this.expires) {
      // The prior snapshot can expire while the post-action read is in flight.
      // Drop its details without cancelling that read or losing the receipt.
      if (this.outcome && this.request) {
        this.clearSnapshot();
        this.notify();
        return;
      }
      this.clearContent(); this.status = this.operation ? 'submitting' : this.record ? 'unknown' : 'unauthorized';
      this.message = this.operation ? '正在核对提交状态。' : this.record ? publicMessage.unknown : publicMessage.unauthorized;
      this.notify();
      if (this.operation) this.operation.abort(); else if (this.visible) void this.refresh(true);
    } else if (this.visible && now >= this.refreshAt && !this.operation) void this.refresh(true);
  }
  requestAction(id: string) {
    const s = this.snapshot;
    if (!this.writable || !s?.identity || !validTarget(s) || !s.allowedActions?.includes(id)) return;
    const action = Object.hasOwn(this.def.actions ?? {}, id) ? this.def.actions?.[id] : undefined;
    if (!action || (this.def.configuration && !this.def.configuration.actions.some(a => a.action === id))) return;
    try {
      const fields = immutable(Object.fromEntries(action.fields.filter(name => Object.hasOwn(this.draft, name)).map(name => [name, this.draft[name]])));
      if (!checkConfiguredFields(this.def.configuration, action.fields, fields, s.data) || !action.validate(fields, s)) { this.message = '请核对必填项与输入内容。'; this.notify(); return; }
      const confirmation = immutable<Confirmation>({ source: this.source, identity: s.identity, target: s.target!, version: s.version!, actionId: id, fields, idempotencyKey: this.engine.newKey() });
      const description = action.describe(confirmation, s);
      if (typeof description.title !== 'string' || !Array.isArray(description.lines) || !description.lines.every(line => typeof line === 'string')) throw new Error('Bad confirmation description');
      this.pending = { confirmation, title: description.title, lines: [...description.lines] };
      this.status = 'confirming'; this.message = ''; this.notify();
    } catch { this.message = '无法创建确认，请重新查询。'; this.notify(); }
  }
  cancel() {
    if (!this.pending) return;
    this.pending = null;
    if (this.status === 'confirming') this.status = this.snapshot ? 'ready' : 'idle';
    this.notify();
  }
  async confirm(expected: Pending): Promise<void> {
    const p = this.pending;
    const s = this.snapshot;
    if (!p || p !== expected || !this.writable || !s || this.status !== 'confirming' || this.request || !sameIdentity(p.confirmation.identity, s.identity) || p.confirmation.version !== s.version || p.confirmation.target !== s.target || sourceKey(p.confirmation.source) !== sourceKey(this.source)) return;
    const action = this.def.actions?.[p.confirmation.actionId];
    if (!action || !s.allowedActions?.includes(p.confirmation.actionId)) return;
    const storage = this.engine.storage;
    const key = this.recordKey;
    try {
      if (!storage || !key) throw new Error('Storage disabled');
      // The receipt may have changed since the confirmation was opened.
      if (this.restoreRecord(s, key, true)) { this.notify(); return; }
    } catch {
      this.clearContent(); this.status = 'error';
      this.message = '无法读取操作核对标识，未发送请求。请重新查询。'; this.notify(); return;
    }
    const record = immutable<PendingRecord>({ identity: p.confirmation.identity, actionId: p.confirmation.actionId, idempotencyKey: p.confirmation.idempotencyKey });
    try { storage.setItem(STORAGE_PREFIX + key, JSON.stringify(record)); }
    catch { this.message = '无法保存操作核对标识，未发送请求。'; this.notify(); return; }
    this.pending = null; this.record = record;
    await this.run(p.confirmation, signal => action.submit(p.confirmation, signal));
  }
  async recover(): Promise<void> {
    if (!this.active || !this.recordKey || !this.record || this.operation || this.request || !this.snapshot || this.engine.clock() >= this.expires || !sameIdentity(this.record.identity, this.snapshot.identity) || !validTarget(this.snapshot)) return;
    const action = this.def.actions?.[this.record.actionId];
    if (!action?.recover) { this.message = '当前业务包不支持核对结果。'; this.notify(); return; }
    const ref = immutable<ConfirmationRef>({ ...this.record, sourceId: this.source.id, target: this.snapshot.target! });
    await this.run(ref, signal => action.recover!(ref, signal));
  }
  private async run(request: ConfirmationRef | Confirmation, call: (signal: AbortSignal) => Promise<ActionResult>) {
    const operation = new AbortController(); this.operation = operation;
    this.status = 'submitting'; this.message = ''; this.notify();
    let status: ActionResult['status'] = 'unknown';
    try {
      const result = await bounded(() => call(operation.signal), operation, 25000);
      if (result && resultStatuses.has(result.status)) status = result.status;
    } catch { /* indeterminate: never automatically resubmit */ }
    if (!this.active || this.operation !== operation) return;
    this.operation = undefined;
    if (status === 'unauthorized' || status === 'unknown') {
      // Denied access to a receipt says nothing about the original write.
      if (status === 'unauthorized' && !Object.hasOwn(request, 'sourceId')) this.removeRecord();
      this.clearContent();
      this.status = status; this.message = publicMessage[status];
      this.notify();
      return;
    }
    this.removeRecord();
    if (status === 'success') this.draft = {};
    this.outcome = { identity: request.identity, target: request.target, status };
    await this.refresh();
  }
  invalidate(preservePending = false) {
    if (!this.live) return;
    this.generation++;
    this.clearContent(); this.state = {};
    this.operation?.abort(); this.operation = undefined;
    if (!preservePending) this.removeRecord();
    this.status = 'unauthorized'; this.message = publicMessage.unauthorized;
    if (this.engine.expanded === this) this.engine.closeExpanded(false);
  }
  dispose(clearStorage: boolean) {
    if (!this.live) return;
    this.live = false; this.clearContent(); this.state = {};
    this.operation?.abort(); this.operation = undefined;
    if (clearStorage) this.removeRecord(); else this.record = null;
    if (this.engine.expanded === this) this.engine.closeExpanded(false);
    this.notify();
  }
}
