import type { Source } from './contract'
import { OPENUI_LIMITS } from './openui-model'

export const FENCE_KIND = 'openui.fence'
const PREFIX = 'openui-mount:'
let mountNumber = 0
export const nextFenceId = () => `${PREFIX}${++mountNumber}`
export interface FenceReference { code: string; streaming: boolean; revision: number; limited: boolean }
export type RawFence = Pick<FenceReference, 'code' | 'streaming' | 'limited'>

export function boundFence(code: string, streaming: boolean): RawFence {
  return { code: code.slice(0, OPENUI_LIMITS.source), limited: code.length > OPENUI_LIMITS.source, streaming }
}
export function advanceFence(old: FenceReference, next: RawFence): FenceReference {
  if (old.code === next.code && old.streaming === next.streaming && old.limited === next.limited) return old
  const revision = old.revision + Number(old.streaming !== next.streaming || !next.streaming || old.limited !== next.limited)
  return { ...next, revision }
}
export function readFenceReference(value: unknown): FenceReference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (typeof r.code !== 'string' || r.code.length > OPENUI_LIMITS.source || typeof r.streaming !== 'boolean' ||
    typeof r.limited !== 'boolean' || typeof r.revision !== 'number' || !Number.isSafeInteger(r.revision) || r.revision < 1) return null
  return { code: r.code, streaming: r.streaming, revision: r.revision, limited: r.limited }
}
export function fenceSource(id: string, sessionId: string | undefined, reference: FenceReference): Source | null {
  if (!sessionId) return null
  return { kind: FENCE_KIND, id, context: { sessionId }, reference: { ...reference }, writable: false }
}
export function validateFenceSource(source: Source): boolean {
  return source.kind === FENCE_KIND && source.id.startsWith(PREFIX) && !!source.context.sessionId &&
    source.writable === false && readFenceReference(source.reference) !== null
}
