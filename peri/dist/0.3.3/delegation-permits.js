import { isDeepStrictEqual } from 'node:util'
import { ToolRejection } from './tool-rejection.js'

/** Turn-local receipts from the relay, AFTER its fresh read-only Agent validation.
 * Never infer authorization from approval policy, a tool title, or prompt text.
 */
export class DelegationPermits {
  constructor() { this.calls = new Map(); this.seen = new Set() }
  record(call) {
    if (call?.name !== 'Agent') return
    if (typeof call.id !== 'string' || !call.id || call.id.length > 200) {
      throw new ToolRejection('子 Agent 调用缺少有效的唯一 ID，未执行委派。')
    }
    if (this.seen.has(call.id)) {
      this.calls.delete(call.id)
      throw new ToolRejection('子 Agent 调用 ID 重复，未执行委派。')
    }
    this.seen.add(call.id)
    const args = JSON.parse(call.arguments)
    this.calls.set(call.id, args)
  }
  consume(call) {
    if (call?.title !== 'Agent' || !this.calls.has(call.toolCallId)) return false
    const args = this.calls.get(call.toolCallId)
    // A receipt is one-shot even if the permission payload was changed.
    this.calls.delete(call.toolCallId)
    return isDeepStrictEqual(args, call.rawInput)
  }
}
