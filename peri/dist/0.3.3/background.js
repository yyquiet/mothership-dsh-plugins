import { setTimeout as delay } from 'node:timers/promises'

const terminal = task => ['completed', 'failed', 'cancelled'].includes(task.status)
const statuses = ['running', 'completing', 'delivery_pending', 'completed', 'failed', 'cancelled']

/** Keep one DSH turn open across Peri's foreground-to-background handoff. */
export class BackgroundTurn {
  constructor(client, sessionId, onProgress = () => {}) {
    this.client = client
    this.sessionId = sessionId
    this.prior = new Set()
    this.executing = new Map()
    this.consumed = new Set()
    this.workflowConsumed = false
    this.onProgress = onProgress
    this.observed = new Map()
  }

  /** Publish live task changes independently of confirmation that the root consumed a result. */
  observe(event, data) {
    if (!data) return
    if (event === 'bg-task-snapshot' && data.source === 'live' && Array.isArray(data.tasks)) {
      for (const task of data.tasks) this.observe('bg-task-updated', task)
      return
    }
    const id = data.task_id
    if (typeof id !== 'string' || !id || id.length > 200 || this.prior.has(id)) return
    const previous = this.observed.get(id)
    let status
    switch (event) {
      case 'bg-task-started': status = 'running'; break
      case 'bg-task-updated': status = data.status; break
      case 'bg-task-completed':
        if (typeof data.success === 'boolean') status = data.success ? 'completed' : 'failed'
        break
      case 'bg-task-cancelled': status = 'cancelled'; break
    }
    const kind = data.kind ?? previous?.kind
    if (!statuses.includes(status) || !['workflow', 'agent'].includes(kind)) return
    if (previous && terminal(previous) && previous.status !== status) return
    const task = { ...previous, ...data, kind, status }
    if (previous && JSON.stringify(previous) === JSON.stringify(task)) return
    this.observed.set(id, task)
    this.onProgress(task)
  }

  started(requestId) {
    if (typeof requestId !== 'string' || !requestId) return
    this.current = requestId
    this.executing.set(requestId, { tasks: new Set(), workflow: false })
  }

  delivered(reminder) {
    const execution = this.executing.get(this.current)
    if (!execution || reminder?.category !== 'task') return
    if (typeof reminder.metadata?.task_id === 'string') execution.tasks.add(reminder.metadata.task_id)
    if (reminder.source === 'workflow' && typeof reminder.metadata?.run_id === 'string') execution.workflow = true
  }

  done(requestId, reason = 'end_turn') {
    const execution = this.executing.get(requestId)
    if (!this.executing.delete(requestId)) return
    if (reason !== 'end_turn') return
    for (const id of execution.tasks) this.consumed.add(id)
    this.workflowConsumed ||= execution.workflow
  }

  async snapshot() {
    const result = await this.client.call('session/bg-tasks', { sessionId: this.sessionId }, 5000)
    if (result?.source !== 'live' || !Array.isArray(result.tasks) || result.tasks.some(task =>
      !task || typeof task.task_id !== 'string' || !task.task_id ||
      !statuses.includes(task.status))) {
      throw new Error('Peri 未确认后台任务状态。')
    }
    return result.tasks
  }

  async begin() {
    const tasks = await this.snapshot()
    if (tasks.some(task => !terminal(task))) throw new Error('Peri 上一轮仍有未收尾的后台任务。')
    this.prior = new Set(tasks.map(task => task.task_id))
  }

  async finish(outcome, signal) {
    const handedOff = outcome?._meta?.peri?.pendingTasks > 0
    for (;;) {
      signal.throwIfAborted()
      const tasks = (await this.snapshot()).filter(task => !this.prior.has(task.task_id))
      this.observe('bg-task-snapshot', { source: 'live', tasks })
      // The terminal snapshot can precede the parent consuming a particular task's result.
      if ((!handedOff || tasks.length > 0) && !this.executing.size && tasks.every(task =>
        terminal(task) && (task.status === 'cancelled' || this.consumed.has(task.task_id) ||
          (task.kind === 'workflow' && this.workflowConsumed)))) return tasks
      await delay(250, undefined, { signal })
    }
  }

  async cancel() {
    const tasks = await this.snapshot()
    const running = tasks.filter(task => !terminal(task))
    if (!running.length) return tasks.filter(task => !this.prior.has(task.task_id))
    // The snapshot belongs to the root task manager. childThreadId would select a different manager.
    await Promise.allSettled(running.map(task => this.client.call('session/cancel-bg-task', {
      sessionId: this.sessionId, taskId: task.task_id,
    }, 11_000)))
    const remaining = await this.snapshot()
    if (remaining.some(task => !terminal(task))) throw new Error('Peri 后台任务未确认停止。')
    return remaining.filter(task => !this.prior.has(task.task_id))
  }

  /** A cancelled projection precedes resource teardown. Retire the binding before reusing any route. */
  async retire() {
    const tasks = await this.cancel()
    for (let attempt = 0; ; attempt++) {
      try {
        await this.client.call('session/close', { sessionId: this.sessionId }, 5000)
        return tasks
      } catch (error) {
        if (error.rpcCode !== -32010 || attempt === 7) throw error
        await delay(500)
      }
    }
  }
}
