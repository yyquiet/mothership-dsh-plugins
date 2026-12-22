import type { Source } from './contract'
import { isModelTree, type ModelNode } from './openui-model'

export const FENCE_KIND = 'openui.fence'
export type FenceReference = { root: ModelNode; streaming: boolean }

/** The transcript supplies both identity components. Never derive a binding
 * from authored metadata, model contents, or the order of React mounts. */
export function fenceSource(blockKey: string, index: number, sessionId: string, reference: FenceReference): Source | null {
  if (!sessionId || !blockKey) return null
  const id = `openui:${index}:${blockKey}`
  if (id.length > 512) return null
  return { kind: FENCE_KIND, id, context: { sessionId }, reference, writable: false }
}

export function validateFenceSource(source: Source): boolean {
  const ref = source.reference
  return source.kind === FENCE_KIND && source.id.length <= 512 && /^openui:\d+:./.test(source.id) && !!source.context.sessionId && source.writable === false &&
    !!ref && typeof ref === 'object' && !Array.isArray(ref) && Object.keys(ref).length === 2 &&
    typeof ref.streaming === 'boolean' && isModelTree(ref.root)
}
