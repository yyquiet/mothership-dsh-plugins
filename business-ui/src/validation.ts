import type { Configuration, Data, JSONValue, ViewDefinition } from './contract';

const blocked = new Set(['__proto__', 'prototype', 'constructor']);
export const safeKey = (key: unknown): key is string => typeof key === 'string' && /^[A-Za-z0-9_.:@/-]{1,160}$/.test(key) && !blocked.has(key);
export const safeField = (key: unknown): key is string => typeof key === 'string' && /^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(key) && !blocked.has(key);
export const safePath = (path: unknown): path is string => typeof path === 'string' && path.length <= 320 && path.split('.').every(safeField);
const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const own = Object.hasOwn;

// A component declared as a class method needs its receiver. Keep component
// references (including React class constructors and lazy components) intact.
export function componentOf<T extends object, K extends keyof T>(owner: T, key: K): T[K] {
  const value = owner[key];
  return typeof value === 'function' && !own(owner, key) && !value.prototype?.isReactComponent ? value.bind(owner) : value;
}

/** Reject executable/non-JSON values and dangerous keys; clone at trust boundaries. */
export function clone<T>(value: T): T {
  let count = 0;
  const visit = (v: unknown, depth: number): JSONValue => {
    if (++count > 250000 || depth > 32) throw new Error('JSON limit');
    if (v === null || typeof v === 'boolean' || typeof v === 'string') {
      if (typeof v === 'string' && v.length > 1000000) throw new Error('String limit');
      return v;
    }
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (Array.isArray(v)) return v.map(x => visit(x, depth + 1));
    if (!plain(v)) throw new Error('Not JSON');
    const out: Data = {};
    for (const [key, val] of Object.entries(v)) {
      if (blocked.has(key)) throw new Error('Unsafe key');
      if (val !== undefined) out[key] = visit(val, depth + 1);
    }
    return out;
  };
  return visit(value, 0) as T;
}
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export const immutable = <T>(value: T): T => freeze(clone(value));
export function readPath(data: Data, path: string): JSONValue | undefined {
  if (!safePath(path)) return undefined;
  let val: unknown = data;
  for (const segment of path.split('.')) {
    if (!plain(val) || !own(val, segment)) return undefined;
    val = val[segment];
  }
  return val as JSONValue | undefined;
}
const exact = (v: unknown, keys: string[]) => plain(v) && Object.keys(v).every(key => keys.includes(key));
const label = (v: unknown) => typeof v === 'string' && v.length <= 300 && !!v.trim();

export function validateConfiguration(def: ViewDefinition): boolean {
  const c = def.configuration;
  if (!c || !exact(c, ['schemaVersion', 'view', 'renderer', 'source', 'fields', 'actions']) ||
      c.schemaVersion !== '1.0' || c.view !== def.viewId || c.renderer !== def.renderer.id || !def.sourceKinds.includes(c.source) ||
      !Array.isArray(c.fields) || c.fields.length > 100 || !Array.isArray(c.actions) || c.actions.length > 30) return false;
  const paths = new Set(def.readablePaths ?? []);
  const actions = def.actions ?? {};
  const fields = new Set(Object.values(actions).flatMap(a => a.fields));
  const seenFields = new Set<string>();
  for (const f of c.fields) {
    if (!plain(f) || (f.label !== undefined && !label(f.label))) return false;
    if (f.component === 'Text') {
      if (!exact(f, ['component', 'bind', 'label']) || !safePath(f.bind) || !paths.has(f.bind)) return false;
    } else if (f.component === 'Select' || f.component === 'Input' || f.component === 'Textarea') {
      if (!exact(f, f.component === 'Select' ? ['component', 'field', 'options', 'label', 'required'] : ['component', 'field', 'label', 'required']) ||
          !safeField(f.field) || !fields.has(f.field) || seenFields.has(f.field) || (f.required !== undefined && typeof f.required !== 'boolean')) return false;
      seenFields.add(f.field);
      if (f.component === 'Select' && (!safePath(f.options) || !paths.has(f.options))) return false;
    } else return false;
  }
  const seenActions = new Set<string>();
  return c.actions.every(a => {
    if (!exact(a, ['action', 'label']) || !safeKey(a.action) || !own(actions, a.action) || !label(a.label) || seenActions.has(a.action)) return false;
    seenActions.add(a.action);
    return true;
  });
}
export function checkConfiguredFields(config: Configuration | undefined, actionFields: readonly string[] | undefined, fields: Data, data: Data): boolean {
  if (!config) return true;
  for (const f of config.fields) {
    if (f.component === 'Text' || (actionFields && !actionFields.includes(f.field))) continue;
    const value = own(fields, f.field) ? fields[f.field] : undefined;
    if (typeof value === 'string' && value.length > 8_000) return false;
    const missing = value === undefined || value === null || (typeof value === 'string' && !value.trim());
    if (f.required && missing) return false;
    if (missing) continue;
    if (typeof value !== 'string') return false;
    if (f.component === 'Select') {
      const options = readPath(data, f.options);
      if (!Array.isArray(options) || !options.some(o => plain(o) && o.value === value && typeof o.label === 'string' && o.label.trim())) return false;
    }
  }
  return true;
}
