// Theme copy can change while the active language stays the same.
export function localeRevision({ active, revision = 0 }) {
  return `${active}:${revision}`
}

export const zh = {
  general: '通用助手', assistant: '助手',
  welcome: '欢迎登舰，{name}', hello: '欢迎登舰', home: '返回控制台',
  hide: '隐藏舰景', show: '显示舰景', dark: '切换到深色', light: '切换到浅色',
  agents: '定制 Agent', more: '查看全部', close: '关闭', pick: '请先选择工作区',
  failed: '未能切换 Agent，请重新选择。', unavailable: 'Agent 已不可用，请重新选择。',
}
export const en = {
  general: 'General assistant', assistant: 'Assistant',
  welcome: 'Welcome aboard, {name}', hello: 'Welcome aboard', home: 'Back to console',
  hide: 'Hide ship view', show: 'Show ship view', dark: 'Switch to dark mode', light: 'Switch to light mode',
  agents: 'Custom Agents', more: 'View all', close: 'Close', pick: 'Select a workspace first',
  failed: 'Could not switch Agents. Please select again.', unavailable: 'Agent no longer available. Please select again.',
}
