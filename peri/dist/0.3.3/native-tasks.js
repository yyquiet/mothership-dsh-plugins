import { setTimeout as delay } from 'node:timers/promises'

const terminal = status => ['completed', 'failed', 'cancelled'].includes(status)

/** Native Jobs are observers of Peri-owned work, never additional model executions. */
export class NativeTasks {
  constructor(jobs, owner, client, sessionId, onError = () => {}) {
    Object.assign(this, { jobs, owner, client, sessionId, onError })
    this.tasks = new Map()
    this.closed = false
  }

  observe(task) {
    if (this.closed || !this.jobs) return
    let entry = this.tasks.get(task.task_id)
    if (!entry) {
      let resolve
      entry = { done: new Promise(r => { resolve = r }), resolve: value => resolve(value), task }
      try {
        entry.id = this.jobs.start({
          kind: 'peri', owner: this.owner,
          label: `Peri ${task.kind === 'agent' ? '子 Agent' : 'Workflow'} · ${String(task.summary || task.task_id).slice(0, 160)}`,
          run: handle => {
            entry.handle = handle
            return { done: entry.done, cancel: () => { void this.cancel(entry).catch(this.onError) } }
          },
        })
        this.tasks.set(task.task_id, entry)
        // A live native waiter collects settlement so tool-jobs does not inject a
        // second completion into the parent. Peri owns parent result delivery.
        entry.collecting = this.collect(entry).catch(this.onError)
      } catch (error) { this.onError(error); return }
    }
    entry.task = task
    entry.handle.updateProgress({ running: '运行中', completing: '收尾中', delivery_pending: '等待 Peri 交付结果',
      completed: '已完成', failed: '失败', cancelled: '已取消' }[task.status] || task.status)
    if (task.output_preview && task.output_preview !== entry.preview) {
      entry.preview = task.output_preview
      entry.handle.append(`[Peri 结果预览]\n${String(task.output_preview).slice(0, 65536)}\n`, { channel: 'log' })
    }
    if (terminal(task.status) && !entry.settled) {
      entry.finalCollection = this.jobs.wait(entry.id, 600000, this.owner).catch(this.onError)
      entry.settled = true
      entry.resolve({ status: { completed: 'completed', failed: 'failed', cancelled: 'killed' }[task.status],
        result: String(task.output_preview || ''), detail: 'Peri 任务状态；结果由 Peri 父会话回收。' })
    }
  }

  async collect(entry) {
    for (;;) {
      const view = await this.jobs.wait(entry.id, 600000, this.owner)
      if (!['running', 'stopping'].includes(view.status)) {
        this.jobs.read(entry.id, this.owner)
        return
      }
    }
  }

  async cancel(entry) {
    if (entry.settled || entry.cancelling) return
    entry.cancelling = true
    try {
      await this.client.call('session/cancel-bg-task', { sessionId: this.sessionId, taskId: entry.task.task_id }, 11000)
      // Acknowledgement is not completion: only a live task update settles it.
      for (let attempt = 0; attempt < 8 && !entry.settled; attempt++) {
        const result = await this.client.call('session/bg-tasks', { sessionId: this.sessionId }, 5000)
        if (result?.source !== 'live' || !Array.isArray(result.tasks)) throw new Error('Peri 取消后的任务状态未确认。')
        const task = result.tasks.find(task => task.task_id === entry.task.task_id)
        if (task) this.observe({ ...entry.task, ...task })
        if (!entry.settled) await delay(250)
      }
      if (!entry.settled) throw new Error('Peri 未确认单任务取消；为防止遗留执行，关闭当前 Peri 连接。')
    } catch (error) {
      // Fail closed: stopping the owning process also stops sibling Peri work.
      try { await this.client.stop() } finally { await this.close(error.message) }
      throw error
    } finally { entry.cancelling = false }
  }

  async close(reason = 'Peri 连接已关闭，任务结果未确认。') {
    this.closed = true
    for (const entry of this.tasks.values()) {
      if (!entry.settled) {
        entry.finalCollection = this.jobs.wait(entry.id, 600000, this.owner).catch(this.onError)
        entry.settled = true
        entry.resolve({ status: 'failed', detail: reason })
      }
    }
    await Promise.allSettled([...this.tasks.values()].map(entry => entry.collecting))
  }
}
