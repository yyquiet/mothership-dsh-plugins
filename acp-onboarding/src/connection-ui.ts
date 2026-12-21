import { createElement as h, useEffect, useRef, useState } from 'react'
import {
  Button,
  IconCheckOutlineMedium,
  IconChevronRightOutlineRegular,
  IconUserOutlineRegular,
  IconGlobeOutlineRegular,
  IconCodeOutlineRegular,
  IconRefreshOutlineRegular,
  IconEyeOutlineRegular,
  IconEyeOffOutlineRegular,
  IconClockOutlineRegular,
  IconCopyOutlineRegular,
  IconLinkOutlineRegular,
  IconWarningOutlineRegular,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { canSelectConnection, invalidField, canReuse, connectionName, connectionKind, connectionId, ONBOARDING_AGENTS } from '../../onboarding/contract.ts'
import type { ConnectionInfo, ApiInput, InvalidField, LoginState, OnboardingAgent, OnboardingView } from '../../onboarding/contract.ts'
import type { AcpSectionWire, AcpTranslate } from './AcpSection.ts'
import { AccountUsageRow } from './AccountUsageRow.ts'
import { agentIcons } from './agent-icons.ts'
import css from './MothershipOnboarding.module.css'

type Language = 'zh' | 'en'

export function AgentMark({ agent }: { agent: OnboardingAgent }) {
  return h('img', {
    className: css.mark, 'data-agent': agent, src: agentIcons[agent],
    width: 38, height: 38, alt: '', draggable: false, 'aria-hidden': true,
  })
}

export function Progress({ language, step, failed }: { language: Language; step: number; failed: boolean }) {
  const titles = language === 'zh' ? ['准备环境', '连接方式', '切换会话'] : ['Set up', 'Connect', 'Switch']
  return h('ol', { className: css.steps }, titles.map((title, index) => {
    const state = index < step ? 'done' : index > step ? 'next' : failed ? 'failed' : 'current'
    return h('li', { key: title, 'data-state': state, 'aria-current': index === step ? 'step' : undefined },
      h('span', { className: css.number, 'aria-hidden': true },
        state === 'done' ? h(IconCheckOutlineMedium, { size: 14 }) : state === 'failed' ? '!' : index + 1),
      title)
  }))
}

function TimeLeft({ expiresAt, language }: { expiresAt: number; language: Language }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  return h('span', { className: css.time, role: 'timer', 'data-urgent': seconds <= 60 },
    h(IconClockOutlineRegular, { size: 14 }), language === 'zh' ? '剩余 ' : 'Time left ',
    Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'))
}

const authLabels = {
  zh: {
    device: '在 OpenAI 授权页粘贴设备码，完成后这里会自动连接。',
    code: '在新标签页登录，复制授权码后回到这里粘贴。',
    deviceCode: '设备码', copy: '复制', copied: '已复制', copyFailed: '请选中设备码，手动复制后再去授权。',
    open: '打开授权页', copyOpen: '复制设备码并前往授权', reopen: '重新打开授权页',
    pending: '等待授权', codeTitle: '授权码', placeholder: '粘贴授权码', submit: '连接',
    invalid: '请粘贴完整的授权码，不要包含空格或换行。',
    privacy: '授权码仅用于本次登录，不会进入聊天记录。',
  },
  en: {
    device: 'Paste this code on the OpenAI page. We’ll connect automatically after you sign in.',
    code: 'Sign in in a new tab, then copy the authorization code and paste it here.',
    deviceCode: 'Device code', copy: 'Copy', copied: 'Copied', copyFailed: 'Select and copy the device code manually before signing in.',
    open: 'Open sign-in page', copyOpen: 'Copy code and sign in', reopen: 'Reopen sign-in page',
    pending: 'Waiting for sign-in', codeTitle: 'Authorization code', placeholder: 'Paste authorization code', submit: 'Connect',
    invalid: 'Paste a complete code without spaces or line breaks.',
    privacy: 'The code is only used for sign-in and stays out of chat history.',
  },
}

interface AuthProps {
  language: Language
  view: OnboardingView
  working: boolean
  submit: (value: string) => void
}

export function Authorization({ language, view, working, submit }: AuthProps) {
  const labels = authLabels[language]
  const [copied, setCopied] = useState<boolean>()
  const [opened, setOpened] = useState(false)
  const [valid, setValid] = useState<boolean>()
  const input = useRef<HTMLInputElement>(null)
  const link = useRef<HTMLAnchorElement>(null)
  const { deviceCode, url } = view
  useEffect(() => {
    const anchor = link.current
    if (!anchor) return
    const doc = anchor.ownerDocument
    if (doc.hasFocus() && doc.activeElement === doc.body) anchor.focus({ preventScroll: true })
  }, [])
  if (!url) return null
  const copyCode = () => {
    if (deviceCode) void writeClipboard(deviceCode).then(setCopied, () => setCopied(false))
  }
  // Keep the browser's native new-tab behavior, even when clipboard permissions are denied.
  const autoCopy = deviceCode && copied === undefined
  return h('div', { className: css.authorization },
    h('div', { className: css.authTitle },
      h('strong', { role: 'status' }, labels.pending),
      view.expiresAt && h(TimeLeft, { language, expiresAt: view.expiresAt })),
    h('p', { className: css.hint }, deviceCode ? labels.device : labels.code),
    deviceCode && h('div', { className: css.device },
      h('code', { 'aria-label': labels.deviceCode }, deviceCode),
      h(Button, { size: 'sm', variant: 'outline', onClick: copyCode },
        h(copied ? IconCheckOutlineMedium : IconCopyOutlineRegular, { size: 14 }),
        h('span', { role: 'status' }, copied ? labels.copied : labels.copy))),
    copied === false && h('p', { className: css.error, role: 'alert' }, labels.copyFailed),
    h('a', {
      ref: link, className: css.authLink, href: url, target: '_blank', rel: 'noreferrer noopener',
      'data-modal-autofocus': '', 'data-primary': !!deviceCode,
      onClick: () => {
        if (autoCopy) copyCode()
        setOpened(true)
        input.current?.focus({ preventScroll: true })
      },
    }, autoCopy ? labels.copyOpen : opened ? labels.reopen : labels.open, h(IconLinkOutlineRegular, { size: 15 })),
    view.acceptsCode && h('form', {
      className: css.codeForm,
      onSubmit: (event: { preventDefault(): void; stopPropagation(): void }) => {
        event.preventDefault()
        event.stopPropagation()
        const value = input.current?.value.trim()
        if (working || !value || !valid) return
        submit(value)
      },
    },
    h('label', { className: css.codeLabel }, labels.codeTitle, h('input', {
      ref: input, type: 'password', required: true, autoComplete: 'off', spellCheck: false,
      disabled: working, placeholder: labels.placeholder, 'aria-invalid': valid === false,
      onChange: (event: { currentTarget: HTMLInputElement }) => {
        const value = event.currentTarget.value.trim()
        setValid(value ? value.length <= 4096 && !/[\x00-\x20\x7f]/.test(value) : undefined)
      },
      onPaste: (event: { stopPropagation(): void }) => event.stopPropagation(),
    })),
    h(Button, { type: 'submit', variant: 'primary', disabled: working || !valid }, labels.submit),
    valid === false
      ? h('p', { className: css.error, role: 'alert' }, h(IconWarningOutlineRegular, { size: 14 }), labels.invalid)
      : h('p', { className: css.caption }, labels.privacy)),
  )
}

const connectionLabels = {
  zh: {
    api: '官方 API Key', gateway: '自定义网关',
    reuse: '沿用工作台 CLI', later: '稍后配置', done: '完成',
    provider: '使用 CLI 当前的网关和计费方式', local: '使用 CLI 当前的凭据和计费方式',
    ready: 'CLI 已就绪', empty: '未检测到凭据', unknown: '暂时无法确认凭据', recheck: '重新检测',
    agy: '使用工作台的 Google 账号，可能影响其他会话',
    base: '网关地址', model: '模型 ID', key: 'API Key', bearer: '使用 Bearer Token',
    test: '测试并连接', testing: '正在测试…', cancel: '取消测试', back: '返回', current: '当前使用',
    privacy: '密钥保存在当前工作台。测试会发送一条简短消息，可能计费。CLI 可能为标题等任务调用其他模型。',
    route: '换账号或网关后，可新建会话或确认交接摘要。',
    address: '请填写 HTTPS 地址。本机回环地址可使用 HTTP。',
    path: '请去掉地址末尾的请求路径，只保留基础地址。',
    invalidModel: '请填写网关提供的模型 ID，不含空格。', invalidKey: '请输入有效密钥，不含空格或换行。',
    edit: '填写服务商提供的模型 ID', reveal: '显示密钥', hide: '隐藏密钥', destination: '请求地址',
  },
  en: {
    api: 'Official API key', gateway: 'Custom gateway',
    reuse: 'Use workbench CLI', later: 'Set up later', done: 'Done',
    provider: 'Use the CLI gateway and billing', local: 'Use the CLI credentials and billing',
    ready: 'CLI ready', empty: 'No credentials found', unknown: 'Unable to check credentials', recheck: 'Check again',
    agy: 'Google sign-in on this host may affect other sessions',
    base: 'Base URL', model: 'Model ID', key: 'API key', bearer: 'Use a bearer token',
    test: 'Test and connect', testing: 'Testing…', cancel: 'Cancel test', back: 'Back', current: 'In use',
    privacy: 'Keys stay on this host. The short test message may incur charges. The CLI may use other models for tasks such as titles.',
    route: 'Start a new session or review the handoff before switching accounts or services.',
    address: 'Use HTTPS or a loopback HTTP address.', path: 'Remove the request path and enter only the base URL.',
    invalidModel: 'Enter a model ID without spaces.', invalidKey: 'Enter a key without spaces or line breaks.',
    edit: 'Model ID from your provider', reveal: 'Show key', hide: 'Hide key', destination: 'Request URL',
  },
}

interface ChoiceProps {
  agent: OnboardingAgent
  language: Language
  saved: { id: string; name: string }[]
  current: string | undefined
  cliRegistered: boolean
  recheckCli(): void
  login: LoginState | undefined
  busy: boolean
  testing: boolean
  error: string
  inspect(id: string, test: boolean): Promise<ConnectionInfo>
  rename(id: string, name: string): Promise<string | undefined>
  apiMessage(info: ConnectionInfo): string
  panel: AcpSectionWire
  translate: AcpTranslate
  clearError(): void
  use(id?: string): void
  account(): void
  submit(value: string): void
  cancelTest(): void
  later(): void
  history: boolean
}

export function ConnectionChoices(props: ChoiceProps) {
  const { agent, language, submit, busy, testing, error, clearError } = props
  const t = connectionLabels[language]
  const [mode, setMode] = useState<ApiInput['mode']>()
  const [invalid, setInvalid] = useState<InvalidField>()
  const [show, setShow] = useState(false)
  const [address, setAddress] = useState('')
  const credential = useRef<HTMLInputElement>(null)
  const tried = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  useEffect(() => {
    if (!busy && !testing) setSubmitting(false)
  }, [busy, testing])
  const gateway = mode === 'gateway'
  const claude = agent === 'claude'
  const agy = agent === 'antigravity'
  const endpoint = claude ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'
  const protocol = claude ? 'Anthropic Messages' : 'OpenAI Responses'
  const path = claude ? '/v1/messages' : '/responses'
  const disabled = busy || testing
  function edit(next?: ApiInput['mode']) {
    clearError()
    tried.current = false
    setInvalid(undefined)
    setShow(false)
    setAddress('')
    setMode(next)
  }
  if (mode && !agy) {
    const destination = gateway ? address.trim().replace(/\/+$/, '') : endpoint
    const problem = invalid ? { address: t.address, path: t.path, model: t.invalidModel, key: t.invalidKey }[invalid] : error
    const badAddress = invalid === 'address' || invalid === 'path'
    const validAddress = destination && invalidField({ mode, base: destination, key: 'x', model: 'x' }) === undefined
    return h('form', {
      className: css.authorization, noValidate: true, autoComplete: 'off',
      onInput: () => { setInvalid(undefined); if (error) clearError() },
      onSubmit: (event: { preventDefault(): void; stopPropagation(): void; currentTarget: HTMLFormElement }) => {
        event.preventDefault()
        event.stopPropagation()
        if (disabled) return
        const form = event.currentTarget
        const data = new FormData(form)
        const field = (key: string) => String(data.get(key) ?? '').trim()
        const input: ApiInput = { mode, key: field('credential'), model: field('model'),
          ...(gateway ? { base: field('url'), bearer: data.has('bearer') } : {}) }
        const issue = invalidField(input)
        setInvalid(issue)
        if (issue) {
          const name = issue === 'model' ? 'model' : issue === 'key' ? 'credential' : 'url'
          form.querySelector<HTMLInputElement>('[name="' + name + '"]')?.focus()
          return
        }
        setShow(false)
        tried.current = true
        setSubmitting(true)
        submit(JSON.stringify(input))
      },
    },
      h('div', { className: css.authTitle }, h('strong', null, t[mode]), h('span', { className: css.caption }, protocol)),
      gateway && h('label', { className: css.codeLabel }, t.base,
        h('input', { type: 'url', name: 'url', placeholder: claude ? 'https://example.com' : 'https://example.com/v1', required: true, maxLength: 1024,
          value: address, disabled, 'aria-invalid': badAddress, onChange: (e: { currentTarget: HTMLInputElement }) => {
            if (tried.current && credential.current) credential.current.value = ''
            tried.current = false
            setAddress(e.currentTarget.value)
          }, spellCheck: false, autoComplete: 'off', 'data-modal-autofocus': '', autoFocus: true })),
      !badAddress && h('div', { className: css.caption }, validAddress ? t.destination + ' · ' + destination + path
        : t.destination + ' · ' + t.base + ' + ' + path),
      h('label', { className: css.codeLabel }, t.model,
        h('input', { name: 'model', required: true, maxLength: 192, autoFocus: !gateway, autoComplete: 'off',
          'aria-invalid': invalid === 'model', disabled, placeholder: t.edit, spellCheck: false })),
      h('div', { className: css.secret },
        h('label', { className: css.codeLabel }, t.key,
          h('input', { ref: credential, name: 'credential', type: show ? 'text' : 'password', required: true, maxLength: 4096,
            'aria-invalid': invalid === 'key', disabled, autoComplete: 'new-password', spellCheck: false,
            onPaste: (e: { stopPropagation(): void }) => e.stopPropagation() })),
        h('button', { type: 'button', className: css.reveal, 'aria-label': show ? t.hide : t.reveal, disabled,
          onClick: () => setShow(!show) }, h(show ? IconEyeOffOutlineRegular : IconEyeOutlineRegular, { size: 16 }))),
      claude && gateway && h('label', { className: css.hint }, h('input', { type: 'checkbox', name: 'bearer', disabled }), ' ', t.bearer),
      problem && !testing && h('p', { className: css.error, role: 'alert' }, problem),
      h('p', { className: css.caption }, t.privacy),
      h('div', { className: css.footer },
        h(Button, { type: 'button', disabled: busy, variant: 'ghost', onClick: testing ? props.cancelTest : () => edit() },
          testing ? t.cancel : t.back),
        h(Button, { type: 'submit', disabled, variant: 'primary' },
          (submitting || testing) && h('span', { className: css.spinner }), submitting || testing ? t.testing : t.test)))
  }
  return h(ConnectionList, { ...props, edit })
}

type EditAction = { id: string; mode: 'actions' | 'rename' | 'remove' | 'test' | 'plan' }

function ConnectionList(props: ChoiceProps & { edit(mode: ApiInput['mode']): void }) {
  const { agent, language, current, saved, busy, login, later, use, account, panel, translate, edit } = props
  const t = connectionLabels[language]
  const text = (zh: string, en: string) => language === 'zh' ? zh : en
  const vendor = agent === 'codex' ? 'ChatGPT' : agent === 'claude' ? 'Claude' : 'Google'
  const isAgy = agent === 'antigravity'
  const base = connectionId(agent)
  const selected = current && connectionKind(agent, current) ? current : undefined
  const [details, setDetails] = useState<Record<string, ConnectionInfo>>({})
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [action, setAction] = useState<EditAction>()
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [count, setCount] = useState<number>()
  const sequence = useRef(0)
  const versions = useRef(new Map<string, number>())
  const ids = saved.map(row => row.id).join(',')
  const disabled = busy || saving
  const kind = (id: string) => connectionKind(agent, id)
  const api = (id: string) => kind(id) === 'gateway' || kind(id) === 'api'
  const active = selected && (selected === base ? props.cliRegistered : saved.some(row => row.id === selected)) ? selected : undefined
  const other = saved.filter(row => row.id !== active)
  const info = (id: string) => details[id] ?? (id === base && login ? { state: login } : undefined)
  async function inspect(id: string, test = false) {
    if (test) setAction(undefined)
    const version = ++sequence.current
    versions.current.set(id, version)
    setLoading(old => ({ ...old, [id]: true }))
    const value = await props.inspect(id, test).catch((): ConnectionInfo => ({ state: 'unknown' }))
    if (version !== versions.current.get(id)) return
    setDetails(old => ({ ...old, [id]: value }))
    setLoading(old => ({ ...old, [id]: false }))
  }
  useEffect(() => {
    let disposed = false
    const ids = [...new Set([...(active ? [active] : []), ...saved.map(row => row.id)])]
    // Local API metadata need not wait for CLI startup. Run CLI checks one at a time.
    const queue = ids.filter(id => !api(id))
    for (const id of ids.filter(api)) void inspect(id)
    async function work() {
      while (!disposed && queue.length) await inspect(queue.shift()!)
    }
    void work()
    return () => { disposed = true; versions.current.clear() }
  }, [ids, active])
  useEffect(() => {
    if (action?.mode !== 'remove') return
    let alive = true
    setCount(undefined)
    void panel.countBoundSessions(action.id).then(n => { if (alive) setCount(n) }).catch(() => {})
    return () => { alive = false }
  }, [action])
  const stateText = (id: string) => {
    const result = info(id)
    if (loading[id] || !result) return text('检测中…', 'Checking…')
    switch (result.state) {
      case 'signed-in': return id === active ? text('已连接', 'Connected') : text('已登录', 'Signed in')
      case 'signed-out': return id === base && id !== active ? text('已安装 · 未登录', 'Installed · Signed out') : text('需要重新授权', 'Sign in again')
      case 'saved': return text('已保存', 'Saved')
      case 'provider': return text('已配置网关', 'Gateway configured')
      case 'verified': return text('验证通过', 'Verified')
      case 'not-installed': return text('未安装', 'Not installed')
      case 'missing': return text('需重新连接', 'Reconnect')
      case 'failed': return text('验证失败', 'Test failed')
      case 'timeout': return text('检测超时', 'Timed out')
      default: return text('暂时无法确认', 'Status unavailable')
    }
  }
  const label = (id: string) => {
    if (id === base) return t.reuse
    const row = saved.find(entry => entry.id === id)
    const value = info(id)
    const raw = connectionName(id, row?.name ?? '', saved.map(item => item.id))
    const prefix = ONBOARDING_AGENTS[agent] + ' · '
    const provider = api(id) ? value?.source : vendor
    if (!provider) return raw || typeName(id)
    if (api(id) && value?.model && raw === prefix + provider + ' · ' + value.model) return provider
    const suffix = raw.slice((prefix + provider).length)
    if (raw && (!raw.startsWith(prefix + provider) || !/^(?: #\d+| \(\d+\))?$/.test(suffix))) return raw
    if (api(id)) return provider + suffix
    const email = value?.email
    if (email && !saved.some(other => other.id !== id && info(other.id)?.email === email)) return email
    return (email ?? vendor + ' ' + text('账号', 'account')) + suffix
  }
  const typeName = (id: string) => id === base ? text('工作台 CLI', 'Workbench CLI') :
    kind(id) === 'gateway' ? t.gateway : api(id) ? t.api : vendor
  function open(id: string, mode: EditAction['mode']) {
    setFailure('')
    if (mode === 'remove') setCount(undefined)
    // Display labels may include a private email and a collision suffix.
    setName(mode === 'rename' ? saved.find(row => row.id === id)?.name ?? '' : '')
    setAction({ id, mode })
  }
  async function apply(id: string, remove: boolean) {
    if (saving || !saved.some(row => row.id === id)) return
    setSaving(true)
    try {
      const error = remove ? await panel.deleteAgent(id) : await props.rename(id, name.trim())
      if (error) setFailure(error)
      else setAction(undefined)
    } catch { setFailure(text('未能保存更改，请重试。', 'Could not save changes. Try again.')) }
    finally { setSaving(false) }
  }
  const small = (title: string, onClick: () => void, off = false) =>
    h(Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: disabled || off, onClick }, title)
  const refresh = (id: string) => h(Button, { type: 'button', size: 'sm', variant: 'ghost',
    disabled: disabled || loading[id], onClick: () => id === base ? props.recheckCli() : api(id) ? open(id, 'test') : void inspect(id) },
    loading[id] ? h('span', { className: css.spinner }) : h(IconRefreshOutlineRegular, { size: 13 }),
    api(id) ? text('测试连接', 'Test') : t.recheck)
  function editor(id: string) {
    if (!action || action.id !== id) return null
    const back = small(text('取消', 'Cancel'), () => setAction(undefined))
    const removing = action.mode === 'remove'
    const entry = (mode: EditAction['mode'], title: string) => small(title, () => open(id, mode))
    return h('div', { className: css.detailBox },
      action.mode === 'actions' ? h('div', { className: css.inlineActions },
        id !== active && refresh(id), entry('rename', text('重命名', 'Rename')), entry('remove', text('移除', 'Remove')))
      : action.mode === 'plan' ? h(AccountUsageRow, { id, t: translate, read: panel.accountUsage, expanded: true })
      : action.mode === 'test' ? h('div', null,
        h('p', { className: css.caption }, text('会向此连接发送一条测试消息，可能产生费用。', 'One test message will be sent. Charges may apply.')),
        h('div', { className: css.footer }, back, small(text('确认测试', 'Run test'), () => void inspect(id, true), !!loading[id])))
      : h('div', null,
        removing ? h('p', { className: css.caption },
          api(id) ? text('移除连接并清除其 API 密钥。', 'Remove this connection and its API key.') :
            text('只移除工作台连接，保留官方登录。', 'Remove the connection without signing out.'),
          count !== undefined && count > 0 && text('涉及 ' + count + ' 个会话。', 'Affects ' + count + ' conversations. '),
          text('原对话保留，需另选连接才能继续。', 'Chats remain. Choose another connection to continue.'))
        : h('label', { className: css.codeLabel }, text('显示名称（工作台可见）', 'Display name (visible on workbench)'),
          h('input', { value: name, maxLength: 60, disabled, autoFocus: true, placeholder: typeName(id),
            onChange: (e: { currentTarget: HTMLInputElement }) => setName(e.currentTarget.value) })),
        h('div', { className: css.footer }, back,
          h(Button, { variant: 'outline', size: 'sm', disabled: disabled || (!removing && !name.trim()), onClick: () => void apply(id, removing) },
            removing ? text('确认移除', 'Remove') : text('保存', 'Save')))))
  }
  function row(id: string) {
    const value = info(id)
    const local = id === base
    const selectedHere = id === active
    const usable = value?.state === 'provider' || value?.state === 'signed-in'
    const official = !local && !api(id)
    const title = label(id)
    const detail = [value?.email && !title.includes(value.email) && value.email,
      value?.source && !title.includes(value.source) && value.source,
      value?.model && !title.includes(value.model) && value.model, value?.plan && value.plan.charAt(0).toUpperCase() + value.plan.slice(1),
      !selectedHere && stateText(id), local && value?.state === 'provider' && t.provider,
      selectedHere && !value?.plan && !value?.model && !local && !value?.email && t.current].filter(Boolean).join(' · ')
    const recover = !loading[id] && (value?.state === 'missing' || value?.state === 'failed' || value?.state === 'signed-out')
    const block = selectedHere || !!loading[id] || !value || !canSelectConnection(agent, id, value.state)
    const showUsage = selectedHere && usable && value?.state !== 'provider' && (agent === 'codex' || isAgy)
    const expanded = action?.id === id
    const icon = local ? IconCodeOutlineRegular : official ? IconUserOutlineRegular : IconGlobeOutlineRegular
    return h('div', { key: id, className: css.profile, 'data-selected': selectedHere },
      h('div', { className: css.row },
        h('button', { type: 'button', className: css.connection, 'data-current': selectedHere,
          disabled: disabled || block, onClick: () => use(local ? undefined : id) },
          h('span', { className: css.methodIcon }, h(icon, { size: 17 })),
          h('span', { className: css.methodText }, h('strong', null, title), detail && h('span', { className: css.caption }, detail)),
          selectedHere ? h(IconCheckOutlineMedium, { size: 16 }) : !block && h(IconChevronRightOutlineRegular, { size: 15 })),
        local ? !selectedHere && refresh(id) :
          h('button', { type: 'button', className: css.more, disabled, 'aria-label': text('管理 ', 'Manage ') + title,
            'aria-expanded': expanded && action?.mode !== 'plan', onClick: () => expanded && action?.mode !== 'plan' ? setAction(undefined) : open(id, 'actions') }, '•••')),
      !loading[id] && value?.error && h('p', { className: css.error, role: 'alert' }, props.apiMessage(value)),
      recover && !local && h('div', { className: css.recovery },
        h('span', { className: css.caption }, text('将新建连接，保留原对话。', 'Creates a new connection and keeps your chats.')),
        official ? small(text('重新授权', 'Sign in again'), account)
          : small(text('添加新密钥', 'Add new key'), () => edit(kind(id) === 'gateway' ? 'gateway' : 'api'))),
      showUsage && h('div', { className: css.planLine }, small(expanded && action?.mode === 'plan' ? text('收起套餐与额度', 'Hide plan and usage') : text('查看套餐与额度', 'View plan and usage'),
        () => expanded && action?.mode === 'plan' ? setAction(undefined) : open(id, 'plan'))),
      editor(id))
  }
  const status = active && info(active)?.state
  const ok = active && !loading[active] && (status === 'verified' || status === 'signed-in')
  const add = (title: string, desc: string, icon: typeof IconLinkOutlineRegular, click: () => void) =>
    h('button', { type: 'button', className: css.connection, onClick: click, disabled },
      h('span', { className: css.methodIcon }, h(icon, { size: 17 })),
      h('span', { className: css.methodText }, h('strong', null, title), desc && h('span', { className: css.caption }, desc)),
      h(IconChevronRightOutlineRegular, { size: 15 }))
  const section = (title: string) => h('h3', { className: css.sectionTitle }, title)
  return h('div', { className: css.authorization, 'data-connections': true },
    active ? h('div', { className: css.cliState, 'data-auth': ok ? 'true' : !loading[active] && status && ['missing', 'failed', 'signed-out'].includes(status) ? 'false' : 'neutral' },
      h('span', { role: 'status' }, stateText(active) + ' · ' + typeName(active)), refresh(active))
      : selected && h('p', { role: 'status', className: css.error }, text('原连接已移除，请选择其他连接。', 'The previous connection was removed. Choose another.')),
    (props.error || failure) && h('p', { className: css.error, role: 'alert' }, props.error || failure),
    active && row(active),
    other.length > 0 && section(text('已保存的连接', 'Saved connections')),
    other.length > 0 && h('div', { className: css.methods }, other.map(item => row(item.id))),
    active !== base && section(text('工作台连接', 'Workbench connection')),
    active !== base && h('div', { className: css.methods }, row(base)),
    section(text('添加连接', 'Add connection')),
    h('div', { className: css.methods },
      add(isAgy ? text('登录 Google 账号', 'Sign in with Google') : text('添加 ' + vendor + ' 账号', 'Add ' + vendor + ' account'),
        isAgy ? t.agy : '', IconUserOutlineRegular, account),
      !isAgy && add(text('添加官方 API Key', 'Add official API key'), agent === 'claude' ? 'api.anthropic.com' : 'api.openai.com', IconCodeOutlineRegular, () => edit('api')),
      !isAgy && add(text('添加自定义网关', 'Add custom gateway'), agent === 'claude' ? 'Anthropic Messages' : 'OpenAI Responses', IconGlobeOutlineRegular, () => edit('gateway'))),
    props.history && h('p', { className: css.caption }, t.route),
    h(Button, { variant: 'ghost', disabled, onClick: later }, saved.length || canReuse(login) ? t.done : t.later))
}
