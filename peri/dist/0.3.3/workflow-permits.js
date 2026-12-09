import { isDeepStrictEqual } from 'node:util'
import { ToolRejection } from './tool-rejection.js'
import { readOnlyWorkflow } from './workflow-plan.js'

/** Turn-local receipts, recorded only after the relay compiles a bounded Workflow.
 * IDs and the entire engine input must match; never authorize arbitrary scripts.
 */
export class WorkflowPermits {
  constructor() { this.calls = new Map(); this.seen = new Set() }
  record(call) {
    if (call?.name !== 'ToolInvoke') return
    const invocation = JSON.parse(call.arguments)
    if (invocation?.name !== 'mcp__peri__Workflow') return
    if (typeof call.id !== 'string' || !call.id || call.id.length > 200) {
      throw new ToolRejection('工作流调用缺少有效的唯一 ID，未执行工作流。')
    }
    if (this.seen.has(call.id)) {
      this.calls.delete(call.id)
      throw new ToolRejection('工作流调用 ID 重复，未执行工作流。')
    }
    this.seen.add(call.id)
    let canonical
    try { canonical = readOnlyWorkflow(invocation.arguments?.args) } catch {
      throw new ToolRejection('工作流调用不是经过验证的固定阶段脚本，未执行工作流。')
    }
    if (!isDeepStrictEqual(invocation.arguments, canonical)) {
      throw new ToolRejection('工作流调用不是经过验证的固定阶段脚本，未执行工作流。')
    }
    this.calls.set(call.id, invocation.arguments)
  }
  consume(call) {
    if (call?.title !== 'mcp__peri__Workflow' || !this.calls.has(call.toolCallId)) return false
    const args = this.calls.get(call.toolCallId)
    // Even an altered permission consumes the one-shot receipt.
    this.calls.delete(call.toolCallId)
    return isDeepStrictEqual(args, call.rawInput)
  }
}
