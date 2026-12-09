import { DatabaseSync } from 'node:sqlite'

const readOnly = '该 Peri 会话当前为只读。请新建 Peri 会话继续。'

/** Persistent ownership and dispatch journal. Only confirmed idle sessions can be reclaimed. */
export class Ledger {
  constructor(path) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS bindings (
        workspace TEXT NOT NULL, session TEXT NOT NULL, cwd TEXT NOT NULL,
        owner TEXT NOT NULL, peri_id TEXT UNIQUE, state TEXT NOT NULL, turn INTEGER,
        PRIMARY KEY (workspace, session)
      );
      CREATE TABLE IF NOT EXISTS inputs (
        workspace TEXT NOT NULL, session TEXT NOT NULL, message TEXT NOT NULL, turn INTEGER NOT NULL,
        PRIMARY KEY (workspace, session, message)
      );
    `)
    const columns = new Set(this.db.prepare('PRAGMA table_info(bindings)').all().map(row => row.name))
    for (const [name, type] of [['home_owner', 'TEXT'], ['host_pid', 'INTEGER'], ['host_start', 'TEXT'], ['peri_pid', 'INTEGER'], ['peri_start', 'TEXT'], ['bridge_scope', 'TEXT']]) {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE bindings ADD COLUMN ${name} ${type}`)
    }
    this.db.exec('UPDATE bindings SET home_owner = owner WHERE home_owner IS NULL')
  }

  acquire(workspace, session, cwd, owner, host, isAlive) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const prior = this.lookup(workspace, session)
      if (!prior) {
        this.reserve(workspace, session, cwd, owner)
      } else {
        if (prior.cwd !== cwd || !prior.peri_id || !['ready', 'closed'].includes(prior.state)) {
          throw new Error('Peri 上轮结果或恢复位置待核对，不能自动重放。请新建会话。')
        }
        if (prior.peri_pid && !prior.peri_start) throw new Error('无法确认 Peri 旧进程身份，不能安全恢复。')
        if (prior.peri_pid && prior.peri_start && isAlive(prior.peri_pid, prior.peri_start)) {
          throw new Error('Peri 旧进程仍在运行，不能创建第二个执行器。')
        }
        // Legacy ready rows have no liveness identity; only explicitly closed legacy rows are safe.
        if (prior.state === 'ready' && (!prior.host_pid || !prior.host_start || isAlive(prior.host_pid, prior.host_start))) {
          throw new Error('Peri 会话仍被其他执行器持有，或无法确认旧执行器已退出。')
        }
        this.db.prepare("UPDATE bindings SET owner = ?, state = 'starting' WHERE workspace = ? AND session = ?")
          .run(owner, workspace, session)
      }
      this.db.prepare('UPDATE bindings SET home_owner = COALESCE(home_owner, ?), host_pid = ?, host_start = ? WHERE workspace = ? AND session = ?')
        .run(owner, host.pid, host.start, workspace, session)
      this.db.exec('COMMIT')
      return prior
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  scope(workspace, session, owner, scope) {
    this.db.prepare('UPDATE bindings SET bridge_scope = ? WHERE workspace = ? AND session = ? AND owner = ?')
      .run(scope ?? 'foreground', workspace, session, owner)
  }

  process(workspace, session, owner, pid, start) {
    this.db.prepare('UPDATE bindings SET peri_pid = ?, peri_start = ? WHERE workspace = ? AND session = ? AND owner = ?')
      .run(pid, start, workspace, session, owner)
  }

  lookup(workspace, session) {
    return this.db.prepare('SELECT * FROM bindings WHERE workspace = ? AND session = ?').get(workspace, session)
  }

  reserve(workspace, session, cwd, owner) {
    const { changes } = this.db.prepare(`
      INSERT INTO bindings (workspace, session, cwd, owner, state) VALUES (?, ?, ?, ?, 'starting')
      ON CONFLICT (workspace, session) DO NOTHING
    `).run(workspace, session, cwd, owner)
    if (!changes) throw new Error(readOnly)
  }

  change(workspace, session, owner, from, to) {
    const { changes } = this.db.prepare(`
      UPDATE bindings SET state = ? WHERE workspace = ? AND session = ? AND owner = ? AND state = ?
    `).run(to, workspace, session, owner, from)
    if (!changes) throw new Error(readOnly)
  }

  bind(workspace, session, owner, periId) {
    const { changes } = this.db.prepare(`
      UPDATE bindings SET peri_id = ?, state = 'ready'
      WHERE workspace = ? AND session = ? AND owner = ? AND state = 'starting'
    `).run(periId, workspace, session, owner)
    if (!changes) throw new Error(readOnly)
  }

  seen(workspace, session, ids) {
    const input = this.db.prepare('SELECT 1 FROM inputs WHERE workspace = ? AND session = ? AND message = ?')
    return ids.filter(id => input.get(workspace, session, id))
  }

  prepare(workspace, session, owner, turn, ids) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.change(workspace, session, owner, 'ready', 'sending')
      const insert = this.db.prepare('INSERT INTO inputs VALUES (?, ?, ?, ?)')
      for (const id of ids) insert.run(workspace, session, id, turn)
      this.db.prepare('UPDATE bindings SET turn = ? WHERE workspace = ? AND session = ?').run(turn, workspace, session)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  addInputs(workspace, session, owner, turn, ids) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.lookup(workspace, session)
      if (row?.owner !== owner || row.state !== 'sending') throw new Error(readOnly)
      const insert = this.db.prepare('INSERT INTO inputs VALUES (?, ?, ?, ?)')
      for (const id of ids) insert.run(workspace, session, id, turn)
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }

  settle(workspace, session, owner) {
    this.change(workspace, session, owner, 'sending', 'ready')
  }

  closeRun(workspace, session, owner) {
    this.db.prepare(`
      UPDATE bindings SET state = CASE state WHEN 'sending' THEN 'unknown' ELSE 'closed' END
      WHERE workspace = ? AND session = ? AND owner = ? AND state IN ('starting', 'ready', 'sending')
    `).run(workspace, session, owner)
  }

  releaseUnattached(workspace, session, owner) {
    this.db.prepare(`
      DELETE FROM bindings WHERE workspace = ? AND session = ? AND owner = ? AND state = 'starting' AND peri_id IS NULL
    `).run(workspace, session, owner)
    this.db.prepare("UPDATE bindings SET state = 'closed' WHERE workspace = ? AND session = ? AND owner = ? AND state = 'starting' AND peri_id IS NOT NULL")
      .run(workspace, session, owner)
  }

  close() {
    this.db.close()
  }
}
