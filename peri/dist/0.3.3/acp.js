import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

// Peri may replay inline image history during session/load; keep a finite larger bound.
const MAX_FRAME = 64 * 1024 * 1024

/** ACP v1 JSON-RPC transport. Reverse requests run independently of forward replies. */
export class Acp {
  constructor(executable, args, options, settings) {
    this.child = spawn(executable, args, { ...options, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'ignore'] })
    this.pending = new Map()
    this.nextId = 0
    this.closed = false
    this.buffer = Buffer.alloc(0)
    this.child.stdout.on('data', data => this.receive(data))
    this.child.once('error', () => this.fail('无法启动 Peri 进程。'))
    this.child.stdin.on('error', () => this.fail('Peri 输入流已结束。'))
    this.child.once('close', () => this.fail('Peri 进程已退出。'))
    if (settings) {
      const data = Buffer.from(JSON.stringify(settings))
      const header = Buffer.alloc(4)
      header.writeUInt32BE(data.length)
      this.child.stdin.write(Buffer.concat([header, data]))
    }
  }

  fail(message) {
    if (this.closed) return
    this.closed = true
    for (const entry of this.pending.values()) entry.reject(new Error(message))
    this.pending.clear()
    this.onClose?.()
  }

  send(frame) {
    if (!this.closed) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
  }

  call(method, params, timeout = 20_000) {
    if (this.closed) return Promise.reject(new Error('Peri 连接已关闭。'))
    return new Promise((resolve, reject) => {
      const id = ++this.nextId
      const finish = callback => value => {
        clearTimeout(timer)
        this.pending.delete(id)
        callback(value)
      }
      const timer = setTimeout(() => this.pending.get(id)?.reject(new Error('Peri 响应超时。')), timeout)
      this.pending.set(id, { resolve: finish(resolve), reject: finish(reject) })
      this.send({ id, method, params })
    })
  }

  notify(method, params) {
    this.send({ method, params })
  }

  receive(data) {
    this.buffer = Buffer.concat([this.buffer, data])
    try {
      while (!this.closed) {
        const end = this.buffer.indexOf(10)
        if (end < 0) {
          if (this.buffer.length > MAX_FRAME) throw new Error()
          return
        }
        if (end > MAX_FRAME) throw new Error()
        const line = this.buffer.subarray(0, end)
        this.buffer = this.buffer.subarray(end + 1)
        if (line.length) this.dispatch(JSON.parse(line))
      }
    } catch {
      this.fail('Peri 发出的 ACP 消息无效。')
      void this.stop()
    }
  }

  dispatch(frame) {
    if (frame?.jsonrpc !== '2.0') throw new Error()
    if (typeof frame.method === 'string') {
      if (frame.id === undefined) {
        this.onNotification?.(frame.method, frame.params)
        return
      }
      Promise.resolve().then(() => {
        if (!this.onRequest) throw new Error()
        return this.onRequest(frame.method, frame.params, frame.id)
      }).then(result => this.send({ id: frame.id, result }), () => {
        this.send({ id: frame.id, error: { code: -32601, message: 'Unsupported ACP client request' } })
      })
      return
    }
    const entry = this.pending.get(frame.id)
    if (frame.error) {
      const error = new Error('Peri 未能完成当前请求，请检查模型路由和执行环境。')
      error.rpcCode = frame.error.code
      error.periModelFailure = frame.error.code === -32000 && ['llm', 'llm_http'].includes(frame.error.data?.kind)
      entry?.reject(error)
    } else {
      entry?.resolve(frame.result)
    }
  }

  stop() {
    return this.stopping ??= this.stopChild()
  }

  async stopChild() {
    this.fail('Peri 连接已关闭。')
    const pid = this.child.pid
    if (!pid) return
    if (process.platform === 'win32') {
      // The DSH ACL runner owns a kill-on-close job for its entire child tree.
      this.child.stdin.destroy()
      if (this.child.exitCode === null && this.child.signalCode === null) {
        const stopped = once(this.child, 'exit')
        this.child.kill()
        await Promise.race([stopped, delay(2000, undefined, { ref: false })])
      }
      return
    }
    const signal = kind => {
      try { process.kill(-pid, kind) } catch (error) { if (error.code !== 'ESRCH') throw error }
    }
    this.child.stdin.destroy()
    signal('SIGTERM')
    const exited = this.child.exitCode !== null || this.child.signalCode !== null
    if (!exited) await Promise.race([once(this.child, 'exit'), delay(500, undefined, { ref: false })]).catch(() => {})
    signal('SIGKILL')
  }
}
