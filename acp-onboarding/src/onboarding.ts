import { createElement as h, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconClockOutlineRegular,
  IconCloseOutlineRegular,
  IconWarningOutlineRegular,
  Toast,
  IconLinkOutlineRegular,
  Menu,
  Modal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { canSelectConnection, managedCli, cliLaunchChanged, canReuse, connectionName, connectionId, matchesConnection, LoginChecks, selectionState, profileEnv, ONBOARDING_AGENTS, ONBOARDING_CATALOG_IDS, isOnboardingAgent } from '../../onboarding/contract.ts'
import type { ApiFailure, LoginState, OnboardingProfile, OnboardingAction, OnboardingAgent, OnboardingView } from '../../onboarding/contract.ts'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { HostObservable, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { AcpRemoteLike } from '../data/acp-remote.ts'
import type { AcpPanelController, SettingsScopeLike } from '../data/controller.ts'
import { draftFromCatalogEntry } from '../data/logic.ts'

import type { AcpSectionWire, AcpTranslate } from './AcpSection.ts'
import { selectedAgentProvider } from './composer-provider.ts'
import { AgentMark, Authorization, ConnectionChoices, Progress } from './connection-ui.ts'
import css from './MothershipOnboarding.module.css'

class ConnectionError extends Error {}
const autoFocus = { 'data-modal-autofocus': '' }
const agents = Object.keys(ONBOARDING_AGENTS).filter(isOnboardingAgent)
const activePhases = new Set(['installing', 'testing', 'starting-login', 'authorize', 'verifying'])

const copy = {
  zh: {
    manage: '管理连接', choose: '选择连接方式', testing: '正在验证 API 和模型…', saved: '已保存',
    signIn: '待配置',
    signedIn: 'CLI 已认证',
    checkLogin: '检查中',
    unknown: '状态未知',
    notInstalled: '未安装',
    chooser: '选择 Agent',
    switching: '正在切换会话模型…',
    unconfirmed: '会话还未确认切换，请稍后重试。',
    currentReady: '当前会话正在使用',
    current: '当前选择', reconnect: '需重新连接',
    pending: '待授权',
    resume: '继续授权',
    connecting: '连接中',
    attention: '需处理',
    workingHint: '首次安装可能需要几分钟，可以先收起窗口。',
    checkHint: '优先复用工作台上的 CLI 配置。',
    authHint: '官方登录不会覆盖现有 API 连接。',
    adapter: '正在安装 ACP 适配器…', cli: '正在安装 CLI…', download: '正在下载 CLI',
    verifyFiles: '正在校验并安装…', credentials: '正在检查工作台 CLI 配置…',
    retryTitle: '连接未完成',
    authCheck: '未检测到 CLI 凭据。请在该电脑完成配置后重试，或选择其他连接方式。',
    close: '关闭',
    background: '收起',
    back: '换一个 Agent',
    cancel: '取消连接',
    retry: '重试连接',
    install: '正在准备所需组件…',
    check: '正在确认连接…',
    startLogin: '正在获取授权链接…',
    verify: '正在确认授权…',
    selected: '已切换到',
    modelUnavailable: '模型列表还在加载，请重新检查。',
    useAgent: '重新切换',
    busy: '会话正在处理任务，空闲后可以重试。',
    manualLogin: '更换连接方式',
    probeFailed: '未能建立 ACP 连接。请检查 CLI 和网关设置，或更换连接方式。',
    configureFailed: '保存 Agent 设置失败，请重试。',
    requestFailed: '暂时无法连接，请重试。',
    denied: '当前会话没有权限连接 Agent。',
    concurrent: '这个 Agent 正在另一个会话连接。请在那里完成或取消后再重试。',
    polling: '暂时无法读取进度，正在重试。',
    unsupported: '当前工作台不支持自动安装此 Agent。',
    installFailed: '组件安装失败，请重试。',
    loginFailed: '未完成官方登录。请重新获取授权链接。',
    loginNetwork: '工作台上的 CLI 无法连接授权服务。请检查该电脑或沙盒的网络与代理后重试。',
    loginCode: '授权码已失效。请重新登录，使用新页面提供的授权码。',
    loginExchange: '已提交授权码，但工作台 CLI 未能完成登录。请在该工作台检查网络和账号状态，再重新授权。',
    retryLogin: '重新选择登录方式',
    verifyingHint: '正在等待工作台 CLI 确认登录结果，可以先收起窗口。',
    loginRejected: '厂商拒绝了此次授权请求（HTTP 403）。请检查账号和服务可用地区。',
    expired: '连接请求已过期，请重新连接。',
    cancelled: '已取消连接。',
  },
  en: {
    manage: 'Manage connections', choose: 'Choose connection', testing: 'Testing API and model…', saved: 'Saved',
    signIn: 'Set up',
    signedIn: 'CLI credentials',
    checkLogin: 'Checking',
    unknown: 'Check status',
    notInstalled: 'Not installed',
    chooser: 'Choose an agent',
    switching: 'Switching the conversation model…',
    unconfirmed: 'The switch hasn’t been confirmed. Try again shortly.',
    currentReady: 'Already using',
    current: 'Selected', reconnect: 'Reconnect',
    pending: 'Sign in',
    resume: 'Continue',
    connecting: 'Connecting',
    attention: 'Needs attention',
    workingHint: 'First-time setup can take a few minutes. You can hide this window.',
    checkHint: 'Using the CLI on your workbench when available.',
    authHint: 'Signing in will keep your existing API connections.',
    adapter: 'Installing the ACP adapter…', cli: 'Installing the CLI…', download: 'Downloading CLI',
    verifyFiles: 'Verifying and installing…', credentials: 'Checking workbench CLI credentials…',
    retryTitle: 'Connection incomplete',
    authCheck: 'Couldn’t check your sign-in status. Try again.',
    close: 'Close',
    background: 'Hide',
    back: 'Choose another agent',
    cancel: 'Cancel connection',
    retry: 'Retry connection',
    install: 'Checking and installing required components…',
    check: 'Checking the connection…',
    startLogin: 'Getting your authorization link…',
    verify: 'Confirming authorization…',
    selected: 'Switched to',
    modelUnavailable: 'The model list is still loading. Check again shortly.',
    useAgent: 'Retry switch',
    busy: 'The conversation is busy. Try again when it is idle.',
    manualLogin: 'Change connection',
    probeFailed: 'The agent isn’t ready. Check your CLI or change the connection.',
    configureFailed: 'Couldn’t save the agent settings. Try again.',
    requestFailed: 'Couldn’t connect. Try again.',
    denied: 'This conversation does not have permission to connect an agent.',
    concurrent: 'This agent is connecting in another conversation. Finish or cancel it there, then try again.',
    polling: 'Couldn’t read progress. Retrying…',
    unsupported: 'This workbench cannot install this agent automatically.',
    installFailed: 'Couldn’t install the required components. Try again.',
    loginFailed: 'Sign-in did not finish. Request a new link.',
    loginNetwork: 'The workbench CLI could not reach the sign-in service. Check the network and proxy on that computer or sandbox.',
    loginCode: 'The code is invalid or expired. Sign in again and use the new code.',
    loginExchange: 'The code was submitted, but the workbench CLI could not complete sign-in. Check its network and account status before trying again.',
    retryLogin: 'Choose sign-in method',
    verifyingHint: 'Waiting for the workbench CLI to confirm sign-in. You can hide this window.',
    loginRejected: 'The provider declined this authorization request (HTTP 403). Check your account and supported regions.',
    expired: 'This connection request expired. Connect again.',
    cancelled: 'Connection cancelled.',
  },
} as const

const apiErrors: Record<ApiFailure, [string, string]> = {
  'invalid-api': ['请检查模型 ID、密钥和基础地址。远程网关需要 HTTPS。', 'Check the model ID, key, and base URL. Remote gateways require HTTPS.'],
  'invalid-key': ['密钥无效或已过期（401）。', 'Invalid or expired key (401).'],
  forbidden: ['服务拒绝了请求（403）。请检查权限和地区限制。', 'Access denied (403). Check permissions and region.'],
  'model-denied': ['此模型不存在或无权使用。请检查模型 ID。', 'Model unavailable. Check the model ID and access.'],
  protocol: ['服务没有返回预期的回复。请检查网关协议和基础地址。', 'Unexpected response. Check the gateway protocol and base URL.'],
  quota: ['额度不足，请检查计费账户。', 'Insufficient quota. Check billing.'],
  'rate-limit': ['请求过于频繁，请稍后再试。', 'Rate limited. Try later.'],
  timeout: ['测试超时，未自动重发。', 'Test timed out. No automatic retry.'],
  network: ['工作台无法访问服务，请检查网络和服务状态。', 'Service unreachable from this host.'],
  storage: ['无法保存到此工作台，请检查目录权限。', 'Cannot save on this host. Check permissions.'],
}

interface Props {
  directory: HostObservable<ModelDirectoryState>
  sessionId: string
  language: keyof typeof copy
  remote: AcpRemoteLike
  connectionPanel: AcpSectionWire
  translate: AcpTranslate
  panel: AcpPanelController
  offerSwitch: (target: { provider: string; model: string }) => Promise<boolean>
  settings: SettingsScopeLike
}

type Setup = { agent: OnboardingAgent; view?: OnboardingView; manage?: boolean; refresh?: boolean; notice?: string; profileId?: string; verified?: true }
type ConnectionAction = (setup: Setup) => Promise<void>

export function AgentOnboarding({
  useSessions, useProjection, useRemoteAccess, useWorkspaces,
  ...props
}: Props & Pick<PropsRuntime<'conversation.input.left'>, 'useSessions' | 'useProjection' | 'useRemoteAccess' | 'useWorkspaces'>) {
  const hasHistory = useSessions((list) => list.byId[props.sessionId as keyof typeof list.byId]?.blank === false)
  const inWorkspace = useWorkspaces(list =>
    list.items.some(item => item.sessionIds.some(id => id === props.sessionId)))
  const projection = useProjection('modelSelection')
  // Observe the same model directory as the native picker without starting another catalog request.
  const directory = useSyncExternalStore(props.directory.subscribe, props.directory.getSnapshot)
  const provider = selectedAgentProvider(projection, directory.routable ? directory.current?.provider : undefined)
  const current = provider?.startsWith('acp-') ? provider.slice(4) : undefined
  const canManage = useRemoteAccess('settings/mutate')
  if (!canManage || (!hasHistory && !inWorkspace)) return null
  return h(AgentConnection, { ...props, hasHistory, current, key: props.sessionId })
}

function AgentConnection({
  sessionId, language, remote, panel, connectionPanel, translate, settings, hasHistory, offerSwitch, current,
}: Props & { hasHistory: boolean; current: string | undefined }) {
  // Keep the scope methods bound and observe a stable primitive even when a
  // host materializes a fresh settings object on every getSnapshot call.
  useSyncExternalStore(settings.subscribe, () => {
    const snapshot = settings.getSnapshot()
    return snapshot.status + ':' + snapshot.revision
  })
  const profiles = () => settings.getSnapshot().value?.agents ?? {}
  const displayName = (id: string) => {
    const entries = profiles()
    const name = entries[id]?.name
    return name && connectionName(id, name, Object.keys(entries))
  }
  const selection = selectionState(current, settings.getSnapshot())
  const currentAgent = agents.find(agent => current && matchesConnection(agent, current))
  const privateProfiles = (agent: OnboardingAgent) => Object.entries(profiles())
    .filter(([id]) => matchesConnection(agent, id) && id !== connectionId(agent))
    .map(([id, config]) => ({ id, name: config.name }))
  const labels = copy[language]
  const badgeForSelection = selection === 'selected' ? labels.current : selection === 'missing' ? labels.reconnect
    : selection === 'loading' ? labels.checkLogin : labels.unknown
  const reconnect = !!currentAgent && selection === 'missing'
  const [open, setOpen] = useState(false)
  const [setup, setSetup] = useState<Setup>()
  const [selected, setSelected] = useState<string>()
  const [logins, setLogins] = useState<Partial<Record<OnboardingAgent, LoginState>>>({})
  const checks = useRef(new LoginChecks())
  const [switching, setSwitching] = useState<string>()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [notifyLogin, setNotifyLogin] = useState(false)
  const [pollingInterrupted, setPollingInterrupted] = useState(false)
  const revision = useRef(0)
  const confirming = useRef<string>()
  const view = setup?.view
  const name = setup && ONBOARDING_AGENTS[setup.agent]
  const pending = view !== undefined && activePhases.has(view.phase)
  const ongoing = working || pending || !!switching
  const choosing = !!setup?.manage && (view?.phase === 'prepared' || view?.phase === 'testing')
  const needsAuth = view?.phase === 'authorize'
  const dismissLabel = ongoing ? labels.background : labels.close

  async function request(agent: OnboardingAgent, action: OnboardingAction, id?: string, value?: string): Promise<OnboardingView> {
    const response = await remote.onboardAgent(sessionId, agent, action, id, value)
    if (!response.ok)
      throw new ConnectionError(response.error.code === 'dsh-acp/user-rejected' ? labels.denied
        : response.error.code === 'dsh-acp/config' ? labels.unsupported : labels.requestFailed)
    if (response.value === null && id) {
      if (action === 'api' || action === 'login') {
        const status = await remote.onboardAgent(sessionId, agent, 'status', id)
        if (status.ok && status.value?.phase === 'prepared') throw new ConnectionError(labels.concurrent)
      }
      return { id, phase: 'expired' } as const
    }
    if (response.value === null)
      throw new ConnectionError(action === 'prepare' ? labels.concurrent : labels.requestFailed)
    return response.value
  }

  function run(target: Setup, task: ConnectionAction) {
    ++revision.current
    setWorking(true)
    setError('')
    setPollingInterrupted(false)
    void task(target).catch((cause: unknown) => {
      setError(cause instanceof ConnectionError ? cause.message : labels.requestFailed)
    }).finally(() => setWorking(false))
  }

  // The picker and its click handler share one status read. Never reuse it across login attempts.
  function readLogin(agent: OnboardingAgent): Promise<LoginState> {
    return checks.current.read(agent, async () => {
      const result = await remote.agentLoginState(sessionId, agent)
      return result.ok ? result.value : 'unknown'
    })
  }

  const preparingAgent = setup?.agent
  useEffect(() => {
    if (!preparingAgent || view?.phase !== 'prepared' || !view.profile || view.profile.ref) return
    const state = view.profile.loginState ?? 'unknown'
    checks.current.remember(preparingAgent, state)
    setLogins(previous => ({ ...previous, [preparingAgent]: state }))
  }, [preparingAgent, view])

  useEffect(() => {
    if (!setup || view?.phase !== 'prepared' || !view.expiresAt || working) return
    const expire = () => {
      if (Date.now() < view.expiresAt!) return
      setSetup({ agent: setup.agent, view: { id: view.id, phase: 'expired' } })
    }
    const timer = setTimeout(expire, Math.max(0, view.expiresAt - Date.now()) + 30)
    document.addEventListener('visibilitychange', expire)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', expire)
    }
  }, [setup, view, working])

  const picking = open && !setup
  const showingSetup = open && !!setup
  useEffect(() => {
    if (!picking) return
    let active = true
    setLogins(Object.fromEntries(agents.map(agent => [agent, checks.current.cached(agent)])))
    for (const agent of agents) {
      void readLogin(agent).then(state => {
        if (active) setLogins(previous => ({ ...previous, [agent]: state }))
      })
    }
    return () => { active = false }
  }, [picking, sessionId])

  useEffect(() => {
    if (!switching) return
    if (current === switching && selection === 'selected') {
      setSelected(labels.selected + ' ' + (displayName(switching) ?? name))
      setSwitching(undefined)
      setSetup(undefined)
      setOpen(false)
      return
    }
    const timer = setTimeout(() => {
      setSwitching(undefined)
      setError(labels.unconfirmed)
    }, 10000)
    return () => clearTimeout(timer)
  }, [current, selection, switching, labels])

  async function useAgent(target: Setup) {
    const { agent } = target
    const profileId = target.profileId ?? connectionId(agent)
    setSetup({ agent, profileId })
    if (profileId !== connectionId(agent) && !target.verified) {
      const details = await remote.connectionDetails(sessionId, agent, profileId, false)
      if (!details.ok || !canSelectConnection(agent, profileId, details.value.state))
        return manage({ agent, notice: labels.authCheck })
    }
    const responseModel = await remote.onboardingModel(sessionId, agent, profileId)
    if (!responseModel.ok) throw new ConnectionError(labels.requestFailed)
    const model = responseModel.value
    if (!model) {
      const ready = await remote.health({ recheck: true, agentId: profileId })
      const status = ready.ok && ready.value.providers.find(row => row.id === profileId)?.state
      if (status === 'auth-required') {
        return manage({ agent, notice: language === 'zh'
          ? '所选连接需要授权。请重新登录或选择其他连接。'
          : 'This connection needs authorization. Sign in again or choose another connection.' })
      }
      if (status === 'ready') {
        const retry = await remote.onboardingModel(sessionId, agent, profileId)
        if (retry.ok && retry.value) return switchTo(agent, profileId, retry.value)
      }
      throw new ConnectionError(status === 'ready' ? labels.modelUnavailable : labels.probeFailed)
    }
    await switchTo(agent, profileId, model)
  }

  async function switchTo(agent: OnboardingAgent, profileId: string, model: string) {
    const provider = 'acp-' + profileId
    if (current === profileId) {
      setSelected(labels.currentReady + ' ' + (displayName(profileId) ?? ONBOARDING_AGENTS[agent]))
      setSetup(undefined)
      setOpen(false)
      return
    }
    setSetup({ agent, profileId, verified: true })
    if (hasHistory) {
      // The original conversation retains its Agent. The coordinator owns the
      // decision, cancellation and destination, just as in the native picker.
      if (!await offerSwitch({ provider, model })) throw new ConnectionError(labels.unconfirmed)
      setSetup(undefined)
      setOpen(false)
      return
    }
    const response = await remote.selectBlankSessionModel(sessionId, { provider, model })
    if (!response.ok)
      throw new ConnectionError(response.error.code === 'session/agent-busy' ? labels.busy : labels.requestFailed)
    setSwitching(profileId)
  }

  async function manage({ agent, notice, refresh }: Setup) {
    const target = { agent, manage: true, ...(refresh ? { refresh } : {}), ...(notice ? { notice } : {}) }
    setSetup(target)
    checks.current.delete(agent)
    setSetup({ ...target, view: await request(agent, 'prepare') })
  }

  async function begin({ agent }: Setup) {
    setSetup({ agent })
    const id = connectionId(agent)
    const saved = privateProfiles(agent)
    const existing = profiles()[id]
    if (saved.length) {
      if (saved.length === 1 && !existing && await readLogin(agent) === 'signed-out')
        return useAgent({ agent, profileId: saved[0]!.id })
      return manage({ agent })
    }
    if (existing) {
      const custom = Object.keys(existing.env).some(key =>
        /^(?:ANTHROPIC_|OPENAI_|CODEX_(?:CONFIG|API_KEY)|DEFAULT_AUTH_REQUEST|MODEL_PROVIDER)/.test(key))
      if (custom || (!managedCli(agent, existing) && canReuse(await readLogin(agent)))) return useAgent({ agent })
    }
    setSetup({ agent, view: await request(agent, 'prepare') })
  }

  async function confirm(target: Setup) {
    const { agent, view } = target
    let profile = view?.profile
    if (!view || !profile) throw new ConnectionError(labels.configureFailed)
    if (view.phase !== 'prepared') checks.current.delete(agent)
    if (view.phase === 'prepared' && !target.manage && (!canReuse(profile.loginState) || view.error)) {
      setSetup({ ...target, manage: true })
      return
    }
    if (view.phase === 'prepared' && target.manage && !canReuse(profile.loginState)) {
      // Recheck a login completed in another terminal. Claude's ACP session/new
      // succeeds even when no authenticated provider exists.
      const loginState = await readLogin(agent)
      if (!canReuse(loginState)) throw new ConnectionError(labels.authCheck)
      profile = { ...profile, loginState }
    }
    if (view.phase === 'prepared') {
      const released = await request(agent, 'cancel', view.id)
      if (released.phase !== 'cancelled') throw new ConnectionError(labels.expired)
    }
    const profileId = await saveProfile(agent, profile)
    setSetup({ agent, profileId })
    await useAgent({ agent, profileId, verified: true })
  }

  async function saveProfile(agent: OnboardingAgent, profile: OnboardingProfile) {
    const profileId = connectionId(agent, profile.ref)
    const previous = profiles()[profileId]
    if (!previous || (!profile.ref && managedCli(agent, previous) && cliLaunchChanged(previous, profile))) {
      const draft = draftFromCatalogEntry(ONBOARDING_CATALOG_IDS[agent])
      if (!draft) throw new ConnectionError(labels.configureFailed)
      const provider = profile.source ?? (agent === 'codex' ? 'ChatGPT' : 'Claude')
      const used = new Set(Object.keys(profiles()).map(displayName))
      const prefix = ONBOARDING_AGENTS[agent] + ' · ' + provider
      let label = prefix
      for (let n = 2; used.has(label); n++) label = prefix + ' (' + n + ')'
      const suffix = profile.ref ? label.slice(ONBOARDING_AGENTS[agent].length) : ''
      const failure = await panel.saveAgent(previous ? profileId : undefined, {
        ...draft, id: profileId, name: previous?.name ?? ONBOARDING_AGENTS[agent] + suffix,
        command: profile.command, argsText: profile.args.join('\n'),
        envText: Object.entries(profileEnv(profile)).map(([key, value]) => key + '=' + value).join('\n'),
        loginHint: '',
      }, { checkAfterSave: false })
      if (failure !== undefined) throw new ConnectionError(labels.configureFailed)
    }
    return profileId
  }

  useEffect(() => {
    if (!setup || !view || !pending || working) return
    const target = setup
    const current = view
    const generation = revision.current
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let inFlight = false
    const resume = () => {
      if (!document.hidden && !inFlight && active) {
        clearTimeout(timer)
        void poll()
      }
    }
    async function poll() {
      inFlight = true
      try {
        const next = await request(target.agent, 'status', current.id)
        if (!active || generation !== revision.current) return
        setPollingInterrupted(false)
        if (next.phase !== current.phase || next.url !== current.url || next.deviceCode !== current.deviceCode ||
            next.acceptsCode !== current.acceptsCode || next.error !== current.error ||
            next.progress?.stage !== current.progress?.stage || next.progress?.bytes !== current.progress?.bytes) {
          setError('')
          if (next.phase === 'authorize' || next.phase === 'prepared') setNotifyLogin(true)
          setSetup({ ...target, view: next })
          return
        }
        const transition = current.phase !== 'authorize' && current.phase !== 'installing'
        timer = setTimeout(poll, transition ? 450 : 1100)
      } catch (cause) {
        if (!active || generation !== revision.current) return
        if (cause instanceof Error && cause.message === labels.denied) {
          setSetup({ agent: target.agent })
          setError(labels.denied)
          return
        }
        setPollingInterrupted(true)
        timer = setTimeout(poll, 2200)
      } finally {
        inFlight = false
      }
    }
    document.addEventListener('visibilitychange', resume)
    timer = setTimeout(poll, current.phase === 'authorize' ? 650 : current.progress?.stage === 'download' ? 1100 : 200)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', resume)
      clearTimeout(timer)
    }
  }, [setup, view, pending, working])

  useEffect(() => {
    if (!setup || !view || !['prepared', 'logged-in', 'configured'].includes(view.phase)) return
    const refresh = view.phase === 'prepared' && setup.manage
    if (refresh && !setup.refresh) return
    const signature = `${view.id}/${view.phase}`
    if (confirming.current === signature) return
    confirming.current = signature
    if (refresh) {
      const profile = view.profile
      if (profile && !profile.ref && canReuse(profile.loginState) && profiles()[connectionId(setup.agent)])
        run(setup, async ({ agent }) => { await saveProfile(agent, profile) })
    } else run(setup, confirm)
  }, [setup, view])

  useEffect(() => {
    if (open || (!needsAuth && !choosing && !working && !pending && view?.phase !== 'prepared')) setNotifyLogin(false)
  }, [open, needsAuth, notifyLogin, choosing, pending, working, view])

  const cancelled = view?.phase === 'cancelled'
  const failed = !!error || view?.phase === 'expired' || view?.phase === 'failed'
  const step = setup?.profileId || setup?.verified || view?.phase === 'configured' || view?.phase === 'logged-in' ? 2
    : choosing || view?.phase === 'testing' || needsAuth || view?.phase === 'starting-login' || view?.phase === 'verifying' || view?.error?.startsWith('login-') ||
      view?.error === 'auth-check-failed' || view?.phase === 'expired' ? 1 : 0
  const apiError = view?.error && Object.hasOwn(apiErrors, view.error) ? apiErrors[view.error as ApiFailure][language === 'zh' ? 0 : 1] : ''
  const message = error || apiError || (view?.phase === 'expired' ? labels.expired
    : view?.error === 'unsupported-host' ? labels.unsupported
    : view?.error === 'install-failed' ? labels.installFailed
    : view?.error === 'login-rejected' ? labels.loginRejected
    : view?.error === 'login-network' ? labels.loginNetwork
    : view?.error === 'login-code' ? labels.loginCode
    : view?.error === 'login-exchange' ? labels.loginExchange
    : view?.error === 'auth-check-failed' ? labels.authCheck : labels.loginFailed)
  const progress = view?.progress
  const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1)
  const received = progress?.bytes ?? 0
  const total = progress?.total
  const download = total && received <= total
    ? mb(received) + ' / ' + mb(total) + ' MB · ' + Math.floor(100 * received / total) + '%'
    : mb(received) + ' MB'
  const installing = progress ? {
    adapter: labels.adapter, cli: labels.cli, verify: labels.verifyFiles,
    download: labels.download + ' · ' + download, check: labels.credentials,
  }[progress.stage] : labels.install
  const failedSwitch = failed && setup?.profileId
  const titleFailure = failedSwitch ? (language === 'zh' ? '会话未切换' : 'Session not switched') : labels.retryTitle
  const status = view?.phase === 'testing' ? labels.testing : (switching || setup?.verified) ? labels.switching : view?.phase === 'starting-login' ? labels.startLogin
    : view?.phase === 'verifying' ? labels.verify
    : view?.phase === 'installing' ? installing : labels.check
  const retryLogin = view?.error?.startsWith('login-') && view.error !== 'login-rejected'
  const recovery = setup?.profileId ? useAgent : view?.phase === 'configured' || view?.phase === 'logged-in' ? confirm : begin
  const reset = () => {
    setSetup(undefined)
    setError('')
    confirming.current = undefined
    if (setup && view && ['prepared', 'configured', 'logged-in'].includes(view.phase)) void request(setup.agent, 'cancel', view.id).catch(() => {})
    setPollingInterrupted(false)
  }
  const dismiss = () => {
    setOpen(false)
    if (!ongoing && (cancelled || choosing || failed)) reset()
  }
  const action = view?.phase === 'testing' ? (language === 'zh' ? '验证中' : 'Testing') : failed || cancelled ? labels.attention
    : choosing ? labels.choose : needsAuth ? labels.pending : labels.connecting
  const harness = currentAgent && ONBOARDING_AGENTS[currentAgent] + (reconnect ? ' · ' + labels.reconnect : '')
  const pendingText = setup ? name + ' · ' + action : ''
  const entryLabel = setup ? (harness ? harness + ' / ' : '') + pendingText : harness ? harness + ' · ' + labels.chooser : labels.chooser
  const title = name ?? labels.chooser
  const content = useRef<HTMLDivElement>(null)
  // A removed action can leave keyboard focus on the page behind the modal.
  useEffect(() => {
    const node = content.current
    if (!showingSetup || !node) return
    const focused = node.ownerDocument.activeElement
    if (focused !== node && focused !== node.ownerDocument.body) return
    const control = node.querySelector<HTMLElement>('[data-modal-autofocus]') ?? node
    control.focus({ preventScroll: true })
  }, [showingSetup, setup, failed])

  const loginLabels = {
    provider: language === 'zh' ? 'CLI 网关' : 'CLI provider', 'signed-in': labels.signedIn, 'signed-out': labels.signIn,
    'not-installed': labels.notInstalled, unknown: labels.unknown,
  }
  const items = picking ? agents.map(agent => {
    const login = logins[agent]
    const saved = privateProfiles(agent)
    const badge = currentAgent === agent ? badgeForSelection : saved.length ? labels.saved + ' · ' + saved.length
      : login ? loginLabels[login] : labels.checkLogin
    return {
      id: agent,
      icon: h('span', { className: css.menuIcon, 'aria-hidden': true }, h(AgentMark, { agent })),
      label: h('span', { className: css.menuLabel },
        h('span', { className: css.entryText }, ONBOARDING_AGENTS[agent]),
        h('span', { className: css.badge, 'data-login': currentAgent === agent ? (reconnect ? 'signed-out' : undefined) : saved.length ? undefined : login }, badge)),
    }
  }) : []

  const body = setup && h('div', { className: css.body },
    !choosing && !cancelled && h(Progress, { language, step, failed: failed && !pending }),
    choosing && view ? h(ConnectionChoices, {
      key: view.id,
      agent: setup.agent, language, current, history: hasHistory, saved: privateProfiles(setup.agent),
      cliRegistered: !!profiles()[connectionId(setup.agent)],
      recheckCli: () => run(setup, async ({ agent }) => {
        await request(agent, 'cancel', view.id)
        await manage({ agent, refresh: true })
      }),
      later: dismiss, login: view.profile?.loginState, busy: working, testing: view.phase === 'testing',
      error: error || apiError || setup.notice || '',
      panel: connectionPanel, translate,
      apiMessage: info => info.error ? apiErrors[info.error][language === 'zh' ? 0 : 1] : '',
      rename: (id, name) => panel.renameConnection(id, name),
      inspect: async (id, test) => {
        const response = await remote.connectionDetails(sessionId, setup.agent, id, test)
        if (!response.ok) return { state: 'unknown' }
        const info = response.value
        if (id === connectionId(setup.agent)) {
          const state = info.state
          const login: LoginState = state === 'signed-in' || state === 'signed-out' || state === 'provider' || state === 'not-installed'
            ? state : 'unknown'
          checks.current.remember(setup.agent, login)
          setLogins(previous => ({ ...previous, [setup.agent]: login }))
        }
        return info
      },
      clearError: () => {
        setError('')
        if (view.error || setup.notice) {
          const { error: _error, ...clean } = view
          const { notice: _notice, ...target } = setup
          setSetup({ ...target, view: clean })
        }
      },
      cancelTest: () => run(setup, async ({ agent }) => {
        await request(agent, 'cancel', view.id)
        await manage({ agent })
      }),
      use: (id) => run(setup, async (target) => {
        if (!id) return confirm(target)
        await request(target.agent, 'cancel', view.id)
        setSetup({ agent: target.agent, profileId: id })
        await useAgent({ agent: target.agent, profileId: id })
      }),
      account: () => run(setup, async ({ agent }) => {
        setSetup({ agent, view: await request(agent, 'login', view.id) })
      }),
      submit: (value) => run(setup, async ({ agent }) => {
        setSetup({ agent, manage: true, view: await request(agent, 'api', view.id, value) })
      }),
    }) : needsAuth && view ? h(Authorization, {
      key: view.id, language, view, working,
      submit: (value) => run(setup, async ({ agent }) => {
        setSetup({ ...setup, view: await request(agent, 'code', view.id, value) })
      }),
    }) : h('div', { className: css.notice, 'data-tone': failed ? 'error' : 'normal',
      role: failed ? 'alert' : 'status' },
      failed ? h(IconWarningOutlineRegular, { size: 20 })
        : cancelled ? h(IconClockOutlineRegular, { size: 20 })
        : h('span', { className: css.spinner, 'aria-hidden': true }),
      h('div', null,
        h('strong', null, failed ? titleFailure : cancelled ? labels.cancelled : status),
        !cancelled && h('p', { className: css.hint },
          failed ? (failedSwitch && profiles()[failedSwitch] ? (language === 'zh' ? '连接已保存。' : 'Connection saved. ') : '') + message : view?.phase === 'installing' ? labels.workingHint
            : view?.phase === 'verifying' ? labels.verifyingHint : view?.phase === 'starting-login' ? labels.authHint : labels.checkHint))),
    needsAuth && error && h('p', { className: css.error, role: 'alert' }, error),
    pollingInterrupted && h('p', { className: css.caption, role: 'status' }, labels.polling),
    !choosing && h('div', { className: css.footer },
      ongoing ? h(Button, {
        variant: 'ghost', disabled: !pending || working,
        onClick: () => run(setup, async ({ agent }) => setSetup({ agent, view: await request(agent, 'cancel', view!.id) })),
      }, labels.cancel) : h(Button, { variant: 'ghost', onClick: reset }, labels.back),
      failed && !ongoing && !retryLogin && view?.error !== 'unsupported-host' &&
        h(Button, { variant: 'outline', onClick: () => run(setup, manage) }, labels.manualLogin),
      retryLogin && !ongoing && h(Button, { variant: 'primary', ...autoFocus, onClick: () => run(setup, manage) }, labels.retryLogin),
      ongoing ? h(Button, { variant: 'outline', onClick: dismiss }, labels.background)
        : !apiError && view?.error !== 'unsupported-host' && !view?.error?.startsWith('login-') && h(Button, {
          variant: 'primary', ...autoFocus, onClick: () => run(setup, recovery),
        }, setup.profileId ? labels.useAgent : labels.retry)))

  const entryIcon = failed ? IconWarningOutlineRegular
    : needsAuth ? IconClockOutlineRegular : IconLinkOutlineRegular
  return h('div', { className: css.dock, 'data-mothership-acp-onboarding': true },
    h(Menu, {
      open: picking, items: [...items, { type: 'separator', id: 'connections' }, {
        id: 'manage', label: labels.manage, icon: h(IconLinkOutlineRegular, { size: 16 }),
        submenu: agents.map(agent => ({ id: 'manage-' + agent, label: ONBOARDING_AGENTS[agent],
          icon: h('span', { className: css.menuIcon }, h(AgentMark, { agent })) })),
      }], selectedId: selection === 'selected' ? currentAgent : undefined, side: 'top', portal: true, autoFocus: true,
      className: css.dock, listClassName: css.agentMenu, onClose: dismiss,
      onSelect: (agent) => {
        const managed = agent.slice('manage-'.length)
        if (agent.startsWith('manage-') && isOnboardingAgent(managed)) return run({ agent: managed }, manage)
        if (!isOnboardingAgent(agent)) return
        if (agent === currentAgent) return run({ agent }, manage)
        run({ agent }, begin)
      },
      anchor: h('button', {
        type: 'button', className: css.entry, title: entryLabel, 'aria-label': entryLabel,
        'aria-haspopup': setup ? 'dialog' : 'menu', 'aria-expanded': open,
        'data-state': failed || (reconnect && !setup) ? 'failed' : needsAuth ? 'auth' : ongoing ? 'busy' : 'idle',
        onClick: () => open ? dismiss() : setOpen(true),
        onKeyDown: (event) => {
          if (setup || open || event.key !== 'ArrowDown') return
          event.preventDefault()
          setOpen(true)
        },
      }, h('span', { className: css.entryIcon, 'aria-hidden': true },
        currentAgent ? h(AgentMark, { agent: currentAgent }) : h(entryIcon, { size: 14 })),
      h('span', { className: css.entryText }, harness ?? (!setup ? labels.chooser : '')),
      setup && h('span', { className: css.pending, 'data-active': !!harness },
        ongoing && !needsAuth && h('span', { className: css.spinner }), currentAgent === setup.agent ? action : pendingText),
      !setup && h('span', { className: css.chevron, 'aria-hidden': true }, h(IconChevronDownOutlineRegular, { size: 12 }))),
    }),
    !open && setup && h('span', { className: css.srOnly, role: 'status' }, entryLabel),
    !open && (needsAuth || choosing) && notifyLogin && h(Toast, {
      text: pendingText, icon: h(IconClockOutlineRegular, { size: 16 }),
      actions: [{ label: labels.resume, prefix: ' ', onClick: () => setOpen(true) }],
      onDone: () => setNotifyLogin(false),
    }),
    selected && h(Toast, { tone: 'success', text: selected, onDone: () => setSelected(undefined) }),
    h(Modal, {
      open: showingSetup, onClose: dismiss, title, headless: true,
      ...(css.dialog === undefined ? {} : { className: css.dialog }),
    }, h('div', { ref: content, tabIndex: -1, className: css.content },
      h('div', { className: css.header },
        setup && h(AgentMark, { agent: setup.agent }),
        h('h2', null, title, choosing && h('span', { className: css.subtitle }, labels.manage)),
        h(Button, { size: 'sm', className: css.close, 'aria-label': dismissLabel, title: dismissLabel, onClick: dismiss },
          h(IconCloseOutlineRegular, { size: 16 }))),
      body)),
  )
}
