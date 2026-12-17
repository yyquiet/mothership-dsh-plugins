import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { rootCertificates } from 'node:tls'
import { isDeepStrictEqual } from 'node:util'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import { createUserMessage, LlmError } from '@deepseek-ai/dsh-llm'
import { Acp } from './acp.js'
import { BackgroundTurn } from './background.js'
import { NativeTasks } from './native-tasks.js'
import { DelegationPermits } from './delegation-permits.js'
import { WorkflowPermits } from './workflow-permits.js'
import { approvalResult, formAnswer, formQuestions } from './interactions.js'
import { periExecutable, verifyVersion } from './installer.js'
import { confinePeri } from './sandbox.js'
import { Ledger } from './ledger.js'
import { hostIdentity, processAlive, processStart } from './process-identity.js'
import { startModelRelay } from './model-relay.js'
import { CURRENT_DSH_MODEL } from './native-model.js'
import { createImageBridge } from './image-content.js'
import { accessMode, displayShellCommand, filePolicy, periEnvironment, periSettings, prepareRuntimeDirectory, profileStateDir, readConfig, resolveModel } from './runtime.js'
import { multitaskMode, periInboxInserted, periInputBatch, registerPeriCommands } from './slash-commands.js'
import { ToolUpdates } from './updates.js'
import { TurnWriter } from './turn-writer.js'
import { UserSteering, userQueueSnapshot } from './user-steering.js'
import { readOnlyWorkflow, workflowDeliveryBlocked } from './workflow-plan.js'

export const name = 'dsh-peri-driver'
export const inject = ['approval', 'userQuestions', 'sandbox', 'llm', 'agents', 'agentPresets', 'attachments']

const admitted = { kind: 'enter', messages: [] }
const disabled = '该 Peri 会话当前为只读。请新建 Peri 会话继续。'
const uncertain = 'Peri 上轮结果待核对。当前会话为只读，请新建 Peri 会话继续。'
const CANCELLED = { outcome: { outcome: 'cancelled' } }
const advanced = command => command === 'multitask' || command === 'ultracode'
const stopReasons = ['end_turn', 'max_tokens', 'cancelled', 'refusal', 'max_turn_requests']
const starting = {
  goal: 'Peri 正在读取或推进目标。',
  multitask: 'Peri 正在拆分任务。',
  ultracode: 'Peri 正在制定工作流阶段。',
}

function cwdOf(session, root) {
  const cwd = realpathSync(session.header.cwd ?? root)
  const path = relative(root, cwd)
  if (path === '..' || path.startsWith('..' + sep) || isAbsolute(path)) throw new Error('该会话目录不在 Peri 配置的工作区内。')
  return cwd
}

function checkProjectMcp(cwd) {
  try {
    lstatSync(join(cwd, '.mcp.json'))
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  throw new Error('当前目录包含 Peri 会自动读取的 .mcp.json。请在不加载项目 MCP 的工作区打开 Peri。')
}

function checkWorkflowDirectory(cwd) {
  for (const path of [join(cwd, '.claude'), join(cwd, '.claude', 'workflow-runs')]) {
    try {
      if (!lstatSync(path).isDirectory()) throw new Error('Peri 工作流日志目录必须是工作区中的普通目录。')
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
  }
}

function waitForRuntime(task, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function markedAsDefault(options, key, value) {
  return options?.some(entry => entry.id === key && entry.currentValue === value)
}

/** Use a Host Loader entry while routing only sessions whose recorded preset is Peri. */
export function apply(ctx) {
  const lifetime = new AbortController()
  const states = new Map()
  const imageBridges = new WeakMap()
  const wake = new WeakMap()
  const counters = new WeakMap()
  const commands = new WeakMap()
  const commandBindings = new Map()
  let config
  let ledger
  let workspace

  function usesManagedDriver(agent) {
    if (!agent || ctx.agentPresets.presetForSession(agent.session) !== 'peri') return false
    // DSH retains older preset revisions for their existing Agents during a migration.
    return !ctx.agentPresets.inspectCompositions(agent.ctx).some(revision => revision.modules.some(
      module => module.moduleName === '@mothership/dsh-peri'))
  }

  function releaseCommands(agent) {
    commandBindings.get(agent)?.()
    commandBindings.delete(agent)
  }

  function syncCommands(agent) {
    if (!agent) return
    if (!usesManagedDriver(agent)) {
      releaseCommands(agent)
      return
    }
    if (commandBindings.has(agent)) return
    const registry = agent.ctx.get('commands')
    if (!registry) return
    commandBindings.set(agent, registerPeriCommands(registry, ({ agent: target, name, text, signal }) => {
      if (target !== agent || !usesManagedDriver(agent) || lifetime.signal.aborted) throw new Error(disabled)
      signal.throwIfAborted()
      if (name === 'ultracode' && accessMode(agent.session) === 'read-only') {
        throw new Error('Peri Workflow 需要在工作区写入运行日志。请在允许工作区修改的 Peri 会话使用 /ultracode。')
      }
      const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
      const queued = commands.get(agent) ?? new Map()
      for (const [id, entry] of queued) if (entry.discarded) queued.delete(id)
      if (queued.size >= 64) throw new Error('待发送的 Peri 命令过多。')
      queued.set(message.id, { name, text })
      commands.set(agent, queued)
      try {
        agent.followup(message)
      } catch (error) {
        queued.delete(message.id)
        throw error
      }
    }))
  }

  ctx.on('agent/created', ({ agent }) => { syncCommands(agent) }, { global: true })
  ctx.on('agent-preset/selected', id => { syncCommands(ctx.agents.get(id)) }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    releaseCommands(agent)
    void close(states.get(agent)).catch(error => ctx.logger.warn(error.message))
  }, { global: true })
  for (const agent of ctx.agents.list()) syncCommands(agent)

  function setup(session) {
    if (config) return
    const profile = ctx.get('profileContext')
    const resolved = prepareRuntimeDirectory(readConfig(process.env, {
      stateDir: profileStateDir(profile?.home), workspaceRoot: session.header.cwd,
    }), session.header.cwd)
    ledger = new Ledger(join(resolved.stateDir, 'bindings.sqlite'))
    workspace = resolved.workspaceRoot
    config = resolved
  }

  function online(state, active) {
    return states.get(state.agent) === state && state.active === active &&
      !state.client?.closed && !lifetime.signal.aborted && !active.signal.aborted
  }

  async function reverse(state, method, params, id) {
    const active = state.active
    const approval = method === 'session/request_permission'
    if (!approval && method !== 'elicitation/create') throw new Error()
    const fallback = approval ? CANCELLED : { action: 'cancel' }
    if (!active?.started || params?.sessionId !== state.id || !online(state, active) || active.reverse.has(id)) return fallback
    active.reverse.add(id)
    const request = new AbortController()
    active.requests.set(id, request)
    const signal = AbortSignal.any([active.signal, request.signal])
    try {
      if (approval) {
        const call = params.toolCall
        if (typeof call?.toolCallId !== 'string' || active.approved.has(call.toolCallId)) return fallback
        active.approved.add(call.toolCallId)
        let detail = typeof call.rawInput?.command === 'string' ? displayShellCommand(call.rawInput.command)
          : call.rawInput?.file_path ?? call.rawInput?.path ?? call.title ?? 'Peri 工具'
        if (call.title === 'mcp__peri__Workflow') {
          if (active.scope !== 'ultracode' || state.mode !== 'workspace-write' ||
              params._meta?.peri?.childRun || (params._meta?.peri?.sourceAgentId && params._meta.peri.sourceAgentId !== state.id)) return fallback
          // The exact relay-compiled fixed script was already admitted for this turn.
          // Its engine needs workspace writes for run records; read-only cannot grant.
          if (!active.workflows.consume(call) || accessMode(state.agent.session) !== state.mode || signal.aborted ||
              !isDeepStrictEqual(call.rawInput, readOnlyWorkflow(call.rawInput?.args))) return fallback
          return approvalResult(params.options, 'allowed-once')
        } else if (call.title === 'Agent') {
          if (active.scope !== 'multitask' || call.rawInput?.model !== 'inherit' ||
              params._meta?.peri?.childRun || (params._meta?.peri?.sourceAgentId && params._meta.peri.sourceAgentId !== state.id)) return fallback
          // Only an exact receipt of a relay-validated fresh read-only call is in-scope.
          // Unknown or modified Agent requests fail closed, not via a second approval.
          if (!active.delegations.consume(call) || accessMode(state.agent.session) !== state.mode || signal.aborted) return fallback
          return approvalResult(params.options, 'allowed-once')
        } else if (call.title === 'WebSearch') {
          if (!active.search || typeof call.rawInput?.query !== 'string') return fallback
          detail = call.rawInput.query
        } else if (advanced(active.scope) && !['Read', 'Glob', 'Grep', 'ReadContextArchive'].includes(call.title)) {
          return fallback
        }
        if (active.search && ['Agent', 'mcp__peri__Workflow'].includes(call.title)) {
          detail = '子任务可使用当前 DSH 网页搜索服务。\n' + detail
        }
        const decision = await ctx.approval.request({
          agent: state.agent, signal, toolName: String(call.title ?? 'Peri').slice(0, 140),
          callId: active.writer.toolId(call.toolCallId), reason: String(detail).slice(0, 4000),
        })
        return online(state, active) && !signal.aborted && accessMode(state.agent.session) === state.mode
          ? approvalResult(params.options, decision) : fallback
      }
      const questions = formQuestions(params)
      if (!questions || active.question) return { action: 'decline' }
      active.question = true
      try {
        const answer = await ctx.userQuestions.ask({ agent: state.agent, signal, questions })
        return online(state, active) && !signal.aborted ? formAnswer(questions, answer.answers) : fallback
      } finally {
        active.question = false
      }
    } catch {
      return fallback
    } finally {
      active.requests.delete(id)
    }
  }

  async function close(state) {
    if (!state) return
    if (state.closing) return state.closing
    state.closing = (async () => {
      state.active?.abort.abort()
      try {
        await Promise.all([state.client?.stop(), state.relay?.close()])
      } finally {
        try { state.homeGrant?.dispose() }
        finally {
          await state.nativeTasks?.close()
          states.delete(state.agent)
        }
      }
    })()
    return state.closing
  }

  async function connect(agent, cwd, modelRoute, mode, signal) {
    const session = agent.session
    const owner = randomUUID()
    const prior = ledger.acquire(workspace, session.id, cwd, owner, hostIdentity(), processAlive)
    const state = { owner, cwd, agent, mode, recovering: !!prior,
      multitask: prior?.bridge_scope === 'multitask', goal: prior?.bridge_scope === 'goal' ? 'active' : undefined }
    // Older ledgers did not persist command scope. Recover only the narrow,
    // adapted command shapes from user history; never infer an unrestricted mode.
    if (prior && !prior.bridge_scope) {
      for (const event of session.snapshotEvents()) {
        if (event.type !== 'user/message') continue
        const parts = event.data?.content ?? event.data?.message?.content
        if (!Array.isArray(parts)) continue
        const text = parts.filter(part => part.type === 'text').map(part => part.text).join('\n')
        if (/^\/multitask(?:\s|$)/.test(text)) state.multitask = !/^\/multitask\s+off\s*$/i.test(text)
        if (/^\/goal(?:\s|$)/.test(text)) state.goal = 'active'
      }
    }
    states.set(agent, state)
    const abort = () => void close(state).catch(() => {})
    signal.addEventListener('abort', abort, { once: true })
    try {
      checkProjectMcp(cwd)
      signal.throwIfAborted()
      const program = await waitForRuntime(periExecutable(config), signal)
      signal.throwIfAborted()
      state.relay = await startModelRelay()
      signal.throwIfAborted()
      const homeOwner = prior?.home_owner ?? prior?.owner ?? owner
      if (!/^[0-9a-f-]{36}$/i.test(homeOwner)) throw new Error('Peri 状态目录身份无效，不能恢复。')
      const periHome = join(config.stateDir, 'peri-home', homeOwner)
      if (prior && !lstatSync(periHome).isDirectory()) throw new Error('Peri 历史状态目录不可用。')
      mkdirSync(periHome, { recursive: true, mode: 0o700 })
      if (process.platform === 'win32' && realpathSync.native(periHome) !== periHome) {
        throw new Error('Peri 私有 HOME 不允许使用重定向目录。')
      }
      const caFile = config.caFile || join(config.stateDir, 'ca-roots.pem')
      if (!config.caFile) writeFileSync(caFile, rootCertificates.join('\n'), { mode: 0o600 })
      const env = periEnvironment(program, periHome, caFile)
      await verifyVersion(program, { cwd, env, signal })
      // Peri's Windows default database and log paths use the OS profile even with HOME set.
      const store = process.platform === 'win32' ? ['--db-path', join(periHome, 'threads.db')] : []
      const argv = [program, ...store, 'acp', '--cwd', cwd, '--settings-stdin']
      const confined = await confinePeri(ctx.sandbox, argv, filePolicy(session, cwd, periHome), signal)
      if (confined.warning) ctx.logger.warn(confined.warning)
      const [executable, ...args] = confined.argv
      signal.throwIfAborted()
      if (state.closing || lifetime.signal.aborted) throw new Error(disabled)
      state.homeGrant = confined.grantHome?.()
      state.client = new Acp(executable, args, { cwd, env },
        periSettings([modelRoute], 'opus', state.relay.url, state.relay.searchToken))
      const childPid = state.client.child.pid
      const childStart = childPid && processStart(childPid)
      if (!childStart) throw new Error('无法确认 Peri 子进程身份。')
      ledger.process(workspace, session.id, owner, childPid, childStart)
      state.client.onRequest = (method, params, id) => reverse(state, method, params, id)
      state.client.onNotification = (method, params) => {
        const active = state.active
        if (method === '$/cancel_request') {
          active?.requests.get(params?.requestId ?? params?.id)?.abort()
          return
        }
        if (params?.sessionId !== state.id || state.client.closed) return
        const child = params._meta?.peri?.childRun
        if (method === 'session/update') {
          // Child transcript chunks share the root ACP session ID. Summaries are projected by task ID.
          const source = params._meta?.peri?.sourceAgentId
          if (active && !child && (!source || source === state.id) &&
              !(active.nativeUsage && params.update?.sessionUpdate === 'usage_update')) active.updates.push(params.update)
        } else if (method === 'peri/agent_event' && !child) {
          const event = JSON.parse(params.event_json)
          // An enqueue racing prompt completion may auto-launch a new run. Never grant it tools.
          if (event.type === 'user_input_run_started') {
            if (active) {
              active.steeringError = new Error('Peri 消息在原执行结束后启动，结果需核对。')
              active.steeringOpen = false
              active.abort.abort()
            }
            state.client.notify('session/cancel', { sessionId: state.id })
            void close(state).catch(() => {})
            return
          }
          if (event.type === 'execution_started') {
            const requestId = event.value?.request_id
            if (active && requestId === active.requestId) active.started = true
            else if (active?.steeringIds?.size || !active?.started || !active?.background) {
              state.client.notify('session/cancel', { sessionId: state.id })
              if (active) active.abort.abort()
              return
            }
            active.background?.started(requestId)
          }
          const snapshot = userQueueSnapshot(event)
          if (snapshot && state.steering) {
            state.steering.accept(snapshot)
            if (active) for (const item of snapshot.terminalItems) {
              if (active.steeringIds?.has(item.inputId)) active.steeringIds.set(item.inputId, item.state)
            }
          }
          if (event.type === 'goal_snapshot') state.goal = event.value?.status
          if (event.type === 'llm_retrying' && active?.started && active.modelFailure && !active.retryShown) {
            active.retryShown = true
            active.writer.progress(active.modelFailure.message + 'Peri 正在重试。')
          }
          if (event.type === 'command_feedback' && active?.command === 'compact' &&
              typeof event.value?.message === 'string') active.feedback = event.value.message
        } else if (method === 'peri/agent_event_done') {
          active?.background?.done(params.requestId, params.stopReason)
        } else if (method === 'peri/unstable_event' && !child && active?.started) {
          if (params.event === 'system-reminder' && params.data?.replay === false && !params.data.source_agent_id) {
            active.background?.delivered(params.data.reminder)
          } else {
            active.background?.observe(params.event, params.data)
          }
        }
      }
      state.client.onClose = () => {
        if (state.id) ledger.closeRun(workspace, session.id, owner)
        if (!state.closing) queueMicrotask(() => void close(state).catch(() => {}))
      }
      const handshake = await state.client.call('initialize', {
        protocolVersion: 1, clientInfo: { name: 'dsh-peri', version: '0.5.7' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} },
          _meta: { 'peri.agentEvent': true, 'peri.agentEventDone': true, 'peri.systemReminder': true,
            'peri.tokenStats': true, 'peri.userInputQueue': true, 'peri.userInputQueue.toolBoundary': true } },
      })
      if (handshake?.protocolVersion !== 1) throw new Error('Peri 需要 ACP v1。')
      signal.throwIfAborted()
      let created
      if (prior) {
        if (handshake.agentCapabilities?.loadSession !== true) throw new Error('当前 Peri 不支持恢复会话。')
        created = await state.client.call('session/load', { sessionId: prior.peri_id, cwd, mcpServers: [] })
        state.id = prior.peri_id
      } else {
        created = await state.client.call('session/new', { cwd, mcpServers: [] })
        if (typeof created?.sessionId !== 'string' || !created.sessionId) throw new Error('Peri 未返回会话 ID。')
        state.id = created.sessionId
      }
      if (handshake.agentCapabilities?._meta?.['peri.userInputQueue'] === true &&
          handshake.agentCapabilities?._meta?.['peri.userInputQueue.toolBoundary'] === true) {
        state.steering = new UserSteering(state.client, state.id)
        await state.steering.refresh()
      }
      state.nativeTasks = new NativeTasks(ctx.get('jobs'), session.id, state.client, state.id,
        error => ctx.logger.warn('Peri native task projection: %s', error.message))
      ledger.bind(workspace, session.id, owner, state.id)
      const mode = await state.client.call('session/set_config_option', { sessionId: state.id, configId: 'mode', value: 'default' })
      if (!markedAsDefault(mode?.configOptions, 'mode', 'default')) throw new Error('Peri 未确认进入审批模式。')
      signal.throwIfAborted()
      return state
    } catch (error) {
      if (!state.id) ledger.releaseUnattached(workspace, session.id, owner)
      await close(state)
      await state.relay?.close().catch(() => {})
      throw error
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  function live(agent) {
    const counter = counters.get(agent) ?? { attempt: 0, revision: 0 }
    counters.set(agent, counter)
    const emit = frame => agentEvents(ctx, agent).emit('agent/assistant-stream', { frame: { ...frame, revision: ++counter.revision } })
    return {
      frame: emit,
      start(turn, step) {
        const attemptId = agent.session.id + ':peri-' + ++counter.attempt
        emit({ type: 'start', turn, step, attemptId })
        return attemptId
      },
    }
  }

  ctx.on('agent/pre-step', async ({ agent, messages, turn, signal, modelSelection }, next) => {
    if (!usesManagedDriver(agent)) return next()
    if (signal.aborted || lifetime.signal.aborted) return admitted
    wake.set(agent, signal)
    if (!messages.length) return admitted
    const { session } = agent
    let state
    let active
    let dispatched = false
    try {
      if (session.header.isSeeded || session.header.origin === 'subagent') throw new Error('该分支保留历史。请新建 Peri 会话开始独立对话。')
      setup(session)
      const cwd = cwdOf(session, workspace)
      const mode = accessMode(session)
      checkProjectMcp(cwd)
      const seen = new Set(ledger.seen(workspace, session.id, messages.map(message => message.id)))
      const pending = commands.get(agent)
      const { run: fresh, defer, command } = periInputBatch(messages.filter(message => !seen.has(message.id)), pending)
      if (!fresh.length) return admitted
      if (defer.length) agent.inbox.splice('next-turn', 0, 0, defer)
      for (const message of fresh) pending?.delete(message.id)
      const images = imageBridges.get(agent) ?? createImageBridge(ctx.attachments)
      imageBridges.set(agent, images)
      const prompt = await images.prompt(fresh, signal)
      if (!command) {
        for (const block of prompt) {
          if (block.type === 'text' && /^\s*\/[\p{L}\p{N}_:.-]+(?=\s|$)/u.test(block.text)) block.text = '用户输入文本 ' + JSON.stringify(block.text)
        }
      }
      if (command === 'ultracode') {
        if (mode === 'read-only') throw new Error('Peri Workflow 需要写入工作区运行日志。')
        checkWorkflowDirectory(cwd)
      }
      const manualRoutes = config.routes
      const route = manualRoutes ? manualRoutes[['opus', 'sonnet', 'haiku', 'fable'].indexOf(resolveModel(manualRoutes, modelSelection))]
        : { ...modelSelection }
      const token = route.tokenEnv ? config.env[route.tokenEnv] : undefined
      if (route.tokenEnv && !token) throw new Error('所选模型的网关凭据未配置。')
      const binding = ledger.lookup(workspace, session.id)
      state = states.get(agent)
      if (!state) {
        if (binding && ['sending', 'unknown'].includes(binding.state)) throw new Error(uncertain)
        // Missing binding must never mint a new identity over old history.
        if (!binding && session.snapshotEvents().some(event => event.type === 'user/message')) throw new Error(disabled)
      }
      let contextWindow
      if (!manualRoutes) {
        try {
          if (!route.provider || !route.model) throw new Error()
          const model = await ctx.llm.resolveModelInfo(route.provider, route.model, signal)
          contextWindow = model.context?.contextWindow
        } catch {
          throw new Error('请先在 DSH 选择一个已配置的可用模型。')
        }
      }
      if (state && state.mode !== mode && !state.active) {
        await close(state)
        state = undefined
      }
      if (!state) state = await connect(agent, cwd, { model: CURRENT_DSH_MODEL, contextWindow },
        mode, AbortSignal.any([signal, lifetime.signal]))
      if (state.cwd !== cwd || state.client.closed || state.active) throw new Error(disabled)
      if (state.mode !== mode) throw new Error('Peri 文件访问模式切换尚未完成。')
      signal.throwIfAborted()
      const writer = new TurnWriter({ session, turn, route, cwd, live: live(agent) })
      const abort = new AbortController()
      state.images = images
      const multitask = multitaskMode(command, prompt.find(block => block.type === 'text')?.text ?? '', state.multitask === true)
      if (command === 'multitask' && !multitask.active) {
        state.multitask = false
        prompt[0].text = '用户已退出 Peri 多任务模式。请继续普通对话。'
      }
      const scope = multitask.scope ?? (['active', 'blocked'].includes(state.goal) ? 'goal' : undefined)
      const background = advanced(scope) ? new BackgroundTurn(state.client, state.id, task => {
        writer.taskProgress(task)
        state.nativeTasks.observe(task)
      }) : undefined
      if (background) {
        try {
          await background.begin()
        } catch (error) {
          await close(state)
          throw error
        }
      }
      const turnSignal = AbortSignal.any([abort.signal, signal, lifetime.signal])
      turnSignal.throwIfAborted()
      active = { writer, abort, command, scope, background, requestId: randomUUID(), signal: turnSignal, reverse: new Set(),
        approved: new Set(), delegations: new DelegationPermits(), workflows: new WorkflowPermits(), requests: new Map(), updates: new ToolUpdates(frame => writer.update(frame)) }
      active.nativeUsage = !manualRoutes
      active.steeringIds = new Map()
      active.steeringTail = Promise.resolve()
      active.steeringOpen = true
      state.active = active
      ledger.scope(workspace, session.id, state.owner, multitask.active ? 'multitask' : scope === 'goal' ? 'goal' : undefined)
      ledger.prepare(workspace, session.id, state.owner, turn, fresh.map(message => message.id))
      dispatched = true
      for (const message of fresh) session.append('user/message', message, { surfaceOp: 'append' })
      if (starting[scope]) writer.progress(starting[scope])
      const previous = session.requestContext()
      if (previous?.provider !== route.provider || previous?.model !== route.model || previous?.contextWindow !== contextWindow) {
        session.append('request/context', { provider: route.provider, model: route.model, contextWindow })
      }
      const web = ctx.get('web')
      if (scope !== 'compact' && web?.listProviders().search.length &&
          await web.searchReady(route.provider).catch(() => false)) {
        active.search = (request, searchSignal) => ctx.agents.withInitiator(agent,
          () => web.search({ ...request, llmProvider: route.provider }, searchSignal))
      }
      active.signal.throwIfAborted()
      const allowTools = () => active.started === true
      const relay = { signal: active.signal, allowTools, search: active.search, images,
        onUsage: (usage, requestId) => writer.nativeUsage(usage, requestId),
        onModelFailure: failure => { active.modelFailure = failure },
        onTool: call => {
          active.sentTool = true
          if (active.scope === 'multitask') active.delegations.record(call)
          if (active.scope === 'ultracode') active.workflows.record(call)
        } }
      if (manualRoutes) state.relay.setRoute(route, token, mode, { ...relay, wireModel: CURRENT_DSH_MODEL, command: scope })
      else state.relay.setNativeRoute({ ...relay, llm: ctx.llm, selection: route, sessionId: session.id }, mode, scope)
      const cancelled = () => {
        abort.abort()
        state.client.notify('session/cancel', { sessionId: state.id })
      }
      signal.addEventListener('abort', cancelled, { once: true })
      lifetime.signal.addEventListener('abort', cancelled, { once: true })
      try {
        const done = state.client.call('session/prompt', { sessionId: state.id, requestId: active.requestId, prompt }, 600_000)
          .finally(() => { active.steeringOpen = false })
        let stopped
        const waitForCancel = new Promise(resolve => { stopped = resolve })
        const onCancel = () => stopped()
        if (active.signal.aborted) onCancel()
        else active.signal.addEventListener('abort', onCancel, { once: true })
        try {
          const outcome = await Promise.race([done, waitForCancel.then(async () => {
            await delay(3000, undefined, { ref: false })
            throw new Error(uncertain)
          })])
          if (!stopReasons.includes(outcome?.stopReason)) throw new Error(uncertain)
          await active.steeringTail
          if (active.steeringError) throw new Error(uncertain)
          if (active.steeringIds.size) {
            const snapshot = await state.steering.refresh()
            for (const item of snapshot.terminalItems ?? []) {
              if (active.steeringIds.has(item.inputId)) active.steeringIds.set(item.inputId, item.state)
            }
            if ([...active.steeringIds.values()].some(status => status !== 'delivered')) throw new Error(uncertain)
          }
          if (scope === 'goal' && state.goal === 'blocked') {
            // A blocked Goal can otherwise wake the model after the DSH turn and its approvals close.
            state.client.notify('session/cancel', { sessionId: state.id })
          }
          if (background) {
            const deadline = AbortSignal.any([active.signal, AbortSignal.timeout(600_000)])
            let tasks
            if (!active.signal.aborted && outcome.stopReason !== 'cancelled') {
              try {
                tasks = await background.finish(outcome, deadline)
              } catch (error) {
                if (!active.signal.aborted) {
                  active.backgroundFailed = true
                  throw error
                }
              }
            }
            if (!tasks) {
              tasks = await background.retire()
              active.retired = true
            }
            active.updates.finish()
            for (const task of tasks) writer.background(task)
            if (!active.signal.aborted && tasks.some(workflowDeliveryBlocked)) {
              writer.progress('Peri 工作流已执行完毕，Git 交付检查未通过。阶段输出仍可查看，此会话可以继续。')
            } else if (!active.signal.aborted && tasks.some(task => task.kind === 'workflow' && task.status === 'failed')) {
              writer.progress('Peri 工作流已启动但执行失败，不能当作完成。请查看上方工作流结果中的具体阶段错误；若同时出现工具未执行，那是另一条工具请求被拦截，不表示工作流从未启动。')
            }
          }
          if (!active.signal.aborted && active.feedback) writer.text('text', active.feedback)
          if (!active.signal.aborted && state.goal === 'blocked' && scope === 'goal') {
            writer.text('text', '\n\nPeri 目标已阻塞。你可以在这个 DSH 会话说明新情况，或用 /goal 管理目标。')
          }
          if (!active.signal.aborted && outcome.stopReason === 'end_turn') state.multitask = multitask.active
        } finally {
          active.signal.removeEventListener('abort', onCancel)
        }
      } finally {
        lifetime.signal.removeEventListener('abort', cancelled)
        signal.removeEventListener('abort', cancelled)
      }
      active.updates.finish()
      writer.finish(active.signal.aborted || active.retired ? 'cancelled' : 'error')
      ledger.settle(workspace, session.id, state.owner)
      if (active.retired) await close(state)
      return admitted
    } catch (error) {
      // The ACP response confirms cleanup for this prompt. Keep the live session only when the relay sent no tools.
      if (dispatched && error.periModelFailure && active.started && !active.signal.aborted &&
          !active.sentTool && !active.requests.size && !state.client.closed) {
        active.updates.finish()
        active.writer.finish()
        ledger.settle(workspace, session.id, state.owner)
        const failure = active.modelFailure ?? { code: 'PERI_MODEL_FAILURE', message: 'DSH 模型请求失败。' }
        throw LlmError.fromFailure({ ...failure, message: failure.message + '本轮已结束，可以在当前会话继续。' })
      }
      if (dispatched) {
        if (active?.background && !state.client.closed) {
          active.abort.abort()
          state.client.notify('session/cancel', { sessionId: state.id })
          await active.background.retire().catch(() => {})
        }
        await close(state)
        active?.updates.finish()
        active?.writer.finish(signal.aborted || lifetime.signal.aborted ? 'cancelled' : 'error')
      }
      if (signal.aborted || lifetime.signal.aborted) return admitted
      if (dispatched) {
        if (active.backgroundFailed) throw new Error('Peri 未确认后台任务完成。' + uncertain)
        if (active.modelFailure) {
          throw LlmError.fromFailure({ ...active.modelFailure, message: active.modelFailure.message + uncertain })
        }
      }
      throw new Error(dispatched ? uncertain : error.message)
    } finally {
      active?.abort.abort()
      if (active && state?.active === active) {
        state.active = undefined
        state.relay.setRoute()
      }
    }
  }, { global: true })

  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle') return
    const prior = wake.get(agent)
    wake.delete(agent)
    if (!prior || prior.aborted || lifetime.signal.aborted) return
    const target = agent.inbox.nextStep.length ? 'next-step' : 'next-turn'
    const pending = target === 'next-step' ? agent.inbox.nextStep : agent.inbox.nextTurn
    const message = pending.at(-1)
    if (!message) return
    agent.session.append('agent/inbox/spliced', { target, start: pending.length - 1, removedCount: 1, inserted: [] })
    agent.send(message, target, true)
  }, { global: true })
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    periInboxInserted(commands.get(agent), message)
    const state = states.get(agent)
    const active = state?.active
    // Follow-ups and the four adapted commands retain next-turn semantics.
    if (!state?.steering || !active?.steeringOpen || !active.started || !online(state, active) ||
        message.role !== 'user' || message.source?.kind !== 'user' || commands.get(agent)?.has(message.id)) return
    const index = agent.inbox.nextStep.findIndex(item => item.id === message.id)
    if (index < 0) return
    try {
      ledger.addInputs(workspace, agent.session.id, state.owner, active.writer.turn, [message.id])
      agent.session.append('agent/inbox/spliced', { target: 'next-step', start: index, removedCount: 1, inserted: [] })
      agent.session.append('user/message', message, { surfaceOp: 'append' })
      const inputId = randomUUID()
      active.steeringIds.set(inputId, 'pending')
      active.steeringTail = active.steeringTail.then(async () => {
        if (!active.steeringOpen || !online(state, active)) throw new Error('Peri 消息注入已中断。')
        const content = await state.images.prompt([message], active.signal)
        // Ordinary text is never an unadapted slash command, including mid-turn input.
        for (const block of content) if (block.type === 'text' && /^\s*\/[\p{L}\p{N}_:.-]+(?=\s|$)/u.test(block.text)) {
          block.text = '用户输入文本 ' + JSON.stringify(block.text)
        }
        const request = state.steering.enqueueRequest({ inputId, content,
          originalDraft: message.content.filter(part => part.type === 'text').map(part => part.text).join('\n') })
        if (!active.steeringOpen || !online(state, active)) throw new Error('Peri 本轮已结束，无法确认消息注入。')
        await state.steering.send(request)
      }).catch(error => {
        active.steeringError = error
        active.abort.abort()
        state.client.notify('session/cancel', { sessionId: state.id })
      })
    } catch (error) {
      active.steeringError = error
      active.abort.abort()
      state.client.notify('session/cancel', { sessionId: state.id })
    }
  }, { global: true })
  ctx.on('agent/inbox/discarded', ({ agent, message }) => {
    const entry = commands.get(agent)?.get(message.id)
    if (entry) entry.discarded = true
  }, { global: true })
  ctx.effect(() => async () => {
    lifetime.abort()
    for (const agent of commandBindings.keys()) releaseCommands(agent)
    await Promise.allSettled([...states.values()].map(close))
    ledger?.close()
  })
}
