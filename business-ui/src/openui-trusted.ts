import type { Configuration, Data, JSONValue } from './contract'

const blocked = new Set(['constructor', 'prototype', '__proto__'])
const plain = (o: unknown): o is Record<string, unknown> => !!o && typeof o === 'object' &&
  (Object.getPrototypeOf(o) === Object.prototype || Object.getPrototypeOf(o) === null)
const fieldName = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(v) && !blocked.has(v)
const pathName = (v: unknown): v is string => typeof v === 'string' && v.length <= 320 && v.split('.').every(fieldName)
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k))
const optionalLabel = (v: unknown) => v === undefined || typeof v === 'string' && v.length <= 300

// Additional adapter bounds only. The engine matches paths and actions against
// the *registered view* before this configuration can ever reach the adapter.
export function validateTrustedConfiguration(value: unknown): value is Configuration {
  if (!plain(value) || !exact(value, ['schemaVersion', 'view', 'renderer', 'source', 'fields', 'actions']) ||
    value.schemaVersion !== '1.0' || value.renderer !== 'openui' || typeof value.view !== 'string' || typeof value.source !== 'string' ||
    !Array.isArray(value.fields) || value.fields.length > 32 || !Array.isArray(value.actions) || value.actions.length > 8) return false
  const usedFields = new Set<string>()
  for (const f of value.fields) {
    if (!plain(f) || !optionalLabel(f.label)) return false
    if (f.component === 'Text') {
      if (!exact(f, ['component', 'bind', 'label']) || !pathName(f.bind)) return false
      continue
    }
    if (f.component !== 'Select' && f.component !== 'Textarea' && f.component !== 'Input') return false
    if (!exact(f, ['component', 'field', 'label', 'required', ...(f.component === 'Select' ? ['options'] : [])]) ||
      !fieldName(f.field) || usedFields.has(f.field) || f.required !== undefined && typeof f.required !== 'boolean') return false
    if (f.component === 'Select' && !pathName(f.options)) return false
    usedFields.add(f.field)
  }
  const actions = new Set<string>()
  for (const a of value.actions) {
    if (!plain(a) || !exact(a, ['action', 'label']) || typeof a.action !== 'string' || !a.action || a.action.length > 160 ||
      blocked.has(a.action) || actions.has(a.action) || typeof a.label !== 'string' || !a.label || a.label.length > 300) return false
    actions.add(a.action)
  }
  return true
}

export function readBoundValue(data: Data, path: string): JSONValue | undefined {
  if (!pathName(path)) return undefined
  let current: unknown = data
  for (const key of path.split('.')) {
    if (!plain(current) || !Object.hasOwn(current, key)) return undefined
    current = current[key]
  }
  return current as JSONValue | undefined
}

type Option = { value: string; label: string }
export type ResolvedField =
  | { component: 'Text'; label: string; value: string }
  | { component: 'Select'; label: string; field: string; required: boolean; options: Option[] }
  | { component: 'Input' | 'Textarea'; label: string; field: string; required: boolean }

export function resolveTrustedFields(config: Configuration, data: Data): ResolvedField[] | null {
  if (!validateTrustedConfiguration(config)) return null
  const fields: ResolvedField[] = []
  for (const f of config.fields) {
    if (f.component === 'Text') {
      const value = readBoundValue(data, f.bind)
      if (value === undefined || typeof value === 'object' && value !== null || typeof value === 'string' && value.length > 8_000) return null
      fields.push({ component: 'Text', label: f.label ?? f.bind.split('.').at(-1)!, value: value === null ? '—' : typeof value === 'boolean' ? (value ? '是' : '否') : String(value) })
    } else if (f.component === 'Select') {
      const raw = readBoundValue(data, f.options)
      if (!Array.isArray(raw) || raw.length > 200) return null
      const options: Option[] = [], seen = new Set<string>()
      for (const option of raw) {
        if (!plain(option) || typeof option.value !== 'string' || !option.value || option.value.length > 1_000 || seen.has(option.value) ||
          typeof option.label !== 'string' || option.label.length > 1_000) return null
        seen.add(option.value)
        options.push({ value: option.value, label: option.label })
      }
      fields.push({ component: 'Select', label: f.label ?? f.field, field: f.field, required: f.required === true, options })
    } else fields.push({ component: f.component, label: f.label ?? f.field, field: f.field, required: f.required === true })
  }
  return fields
}

export function validTrustedDraft(fields: ResolvedField[], draft: Data): boolean {
  for (const f of fields) {
    if (f.component === 'Text') continue
    const value = draft[f.field]
    if (value === undefined || value === null || typeof value === 'string' && !value.trim()) {
      if (f.required) return false
      continue
    }
    if (typeof value !== 'string' || value.length > 8_000) return false
    if (f.component === 'Select' && !f.options.some(o => o.value === value)) return false
  }
  return true
}
