const problems = {
  400: 'DSH 当前模型拒绝了请求参数。',
  401: 'DSH 当前模型鉴权失败。请检查模型凭据。',
  402: 'DSH 当前模型的额度不足。',
  403: 'DSH 当前模型拒绝访问。请检查模型权限。',
  404: 'DSH 当前模型或网关路径不可用。',
  408: 'DSH 当前模型请求超时。',
  429: 'DSH 当前模型已限流。',
  504: 'DSH 当前模型请求超时。',
}

const codeStatus = {
  ACCOUNT_QUOTA: 402, QUOTA: 402, AUTH: 401, ACCOUNT_SIGN_IN_REQUIRED: 401,
  ACCOUNT_TOKEN_INVALID: 401, INVALID_CREDENTIAL: 401, MISSING_CREDENTIAL: 401,
  INVALID_REQUEST: 400, MODEL_UNSUPPORTED: 400, UNSUPPORTED_CONTENT: 400,
  UNKNOWN_MODEL: 404, NO_ADAPTER: 404, TIMEOUT: 504, RATE_LIMIT: 429,
}

/** Keep a provider's safe classification without copying response bodies into DSH history. */
export function modelFailure(error) {
  const { code, status: upstream, message: upstreamMessage } = error?.failure ?? error ?? {}
  const numeric = /^HTTP_(\d{3})$/.exec(typeof code === 'string' ? code : '')?.[1]
  // PiAi may preserve an SDK status only as the leading number in its error message.
  const leading = /^([45]\d\d)(?=\s|:)/.exec(typeof upstreamMessage === 'string' ? upstreamMessage : '')?.[1]
  const reported = Number.isInteger(upstream) ? upstream : Number(numeric ?? leading)
  const classified = Object.hasOwn(codeStatus, code) ? codeStatus[code] : 502
  const status = ['QUOTA', 'ACCOUNT_QUOTA', 'CONTEXT_WINDOW_EXCEEDED'].includes(code)
    ? code === 'CONTEXT_WINDOW_EXCEEDED' ? 400 : 402
    : reported >= 400 && reported <= 599 ? reported : classified
  const message = code === 'CONTEXT_WINDOW_EXCEEDED' ? 'DSH 当前模型的上下文已满。' :
    problems[status] ?? (status >= 500 ? 'DSH 模型服务连接中断。' : 'DSH 当前模型拒绝了请求。')
  return { status, code: 'HTTP_' + status, message }
}
