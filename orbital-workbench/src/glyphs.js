import { emblem } from './emblem'
import { lucide } from './lucide'

// Source paths from the workbench prototype. Keep native buttons, shortcuts,
// accessibility names and status indicators; only replace named glyphs.
const outlines = {
  ...lucide,
  new: 'M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M9 15l1-4L19 2l3 3-9 9z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  chat: 'M6 18H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 4z',
  model: 'M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
  attach: 'M13 17.5 11.5 19A5.65 5.65 0 0 1 3.5 11L11 3.5a4 4 0 0 1 5.65 5.65l-7.4 7.4a2.1 2.1 0 0 1-3-3L13 6.8M18.5 12v7m-3.5-3.5h7',
  send: 'M3 10.3 21 3l-7.3 18-2.9-7.8L3 10.3ZM10.8 13.2 21 3M4 20l2.5-2.5',
  bottom: 'M12 3v12M6.5 10l5.5 5.5 5.5-5.5M5 20h14',
  plus: 'M5 12h14M12 5v14',
  close: 'M5 5l14 14M5 19 19 5',
  down: 'M6 9l6 6 6-6',
}
const icons = {
  'sidebar': {
    'new-chat-outline-medium': 'new',
    'search-outline-regular': 'search',
    'apps-add-outline-regular': 'more',
    'folder-open-regular': 'folder',
  },
  'sidebar.panellist': {
    'plugin-pinwheel-outline-regular': 'plugin',
    'clock-outline-regular': 'automation',
  },
  'settings.trigger': { 'settings-outline-medium': 'settings' },
  'sidebar.workspaces': { 'new-chat-outline-regular': 'chat' },
  'sidebar.right.tab.guide.actions': {
    'plugin-pinwheel-outline-regular': 'plugin',
    'plus-outline-regular': 'plus',
  },
  'conversation.composer': {
    'folder-open-regular': 'folder',
    'data-outline-regular': 'model',
  },
}
function svg(size, body) {
  const image = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${body}</svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(image)}") center / contain no-repeat`
}
function replace(selector, style) {
  return `html[data-orbital] ${selector}{${style}; & > * { visibility: hidden; }}`
}
function mask(selector, path) {
  const shape = svg(24, `<path d="${path}" fill="none" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>`)
  return replace(selector, `background:currentColor;mask:${shape}`)
}
// The native guide contains a plugin-owned shell selector. Only decorate
// the leading SVG of each known entry, leaving its nested controls intact.
function guideStyles() {
  const guide = '[data-sidebar-right-guide]'
  const strip = '[data-sidebar-right-panel] [data-dockkit-strip]'
  const compass = svg(24,
    '<style>:root{color-scheme:light dark}</style>' +
    '<circle cx="12" cy="12" r="9.5" stroke="light-dark(#4a6179,#cadff4)" fill="none" stroke-width="1.75"/>' +
    '<path d="M17.5 6.5 14 14 10 10Z" fill="light-dark(#a6470e,#ff9756)"/>' +
    '<path d="M6.5 17.5 14 14 10 10Z" fill="light-dark(#4a6179,#e0f0ff)"/>')
  const folder = svg(32,
    '<path d="M3 24V8q0-2 2-2h8l3 3h10q2 0 2 2v13" fill="#ffc481" stroke="#a34a19" stroke-width="1.7"/>' +
    '<path d="M3 23l2-10h25l-2 11q-.3 2-2 2H5q-2 0-2-3Z" fill="#ff9f53" stroke="#a34a19" stroke-width="1.7" stroke-linejoin="round"/>' +
    '<path d="M8 17h8" stroke="#fff6df" stroke-width="2" stroke-linecap="round"/>')
  const terminal = svg(32,
    '<rect x="3" y="5" width="26" height="22" rx="3" fill="#173958" stroke="#6ca3d1" stroke-width="1.7"/>' +
    '<path d="M4 10h24" stroke="#6ca3d1"/>' +
    '<circle cx="7" cy="7.5" r="1" fill="#ff9955"/>' +
    '<path d="m9 14 4 4-4 4m7 0h6" stroke="#dbf3ff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>')
  const tools = svg(32,
    '<g fill="#aacde9" stroke="#35638d" stroke-width="1.7">' +
    '<rect x="4" y="4" width="9" height="9" rx="2"/>' +
    '<rect x="4" y="19" width="9" height="9" rx="2"/>' +
    '<rect x="19" y="19" width="9" height="9" rx="2"/></g>' +
    '<path d="M19 8.5h9M23.5 4v9" stroke="#f38537" stroke-width="2.5" stroke-linecap="round"/>')
  return [
    // DSH rc.5 has no tab-kind attribute. Limit overrides to the known
    // compass and folder marks, preserving file and extension icons.
    replace(`${strip} [data-slot="sidebar.right.pane.tab.title"] > svg:has(> path[d^="M10.6101 5.39014"])`, `background:${compass};width:19px;height:19px`),
    replace(`${strip} [data-dockkit-tab-title] svg:has(> path[d^="M2.80078 10.2112"])`, `background:${folder};width:19px;height:19px`),
    mask(`${strip} [data-dockkit-split-button] > svg`, outlines.split),
    mask(`${strip} [data-sidebar-right-mode="fullscreen"] > svg`, outlines.expand),
    mask(`${strip} [data-sidebar-right-mode="push"] > svg`, outlines.restore),
    // The right-panel controls already mirror the left icon in DSH.
    mask(`${strip} [data-sidebar-right-toggle] > svg`, outlines.panelClose),
    mask(`${strip} [data-dockkit-add-tab] > svg`, outlines.plus),
    mask(`${strip} [data-dockkit-tab-close] > svg`, outlines.close),
    replace(`${guide} [data-sidebar-right-guide-entry="files"] > span > svg`, `background:${folder}`),
    replace(`${guide} [data-sidebar-right-guide-entry="terminal"] > span > svg`, `background:${terminal}`),
    replace(`${guide} > span > button[aria-haspopup="menu"] > span > svg`, `background:${tools}`),
    mask(`${guide} > span > button[aria-haspopup="menu"]::after`, outlines.down),
    mask(`${guide} [data-sidebar-right-guide-entry="terminal"] [data-icon="dsw-icon-chevron-down-outline-regular"]`, outlines.down),
    mask('[data-files-navigator] [data-icon="dsw-icon-folder-close-regular"]', outlines.folder),
    mask('[data-files-navigator] [data-icon="dsw-icon-folder-open-regular"]', outlines.openFolder),
    mask('[data-files-page] [data-files-reload] > svg', outlines.refresh),
    mask('[data-files-page] [data-files-search-toggle] [data-icon="dsw-icon-search-outline-regular"]', outlines.search),
  ]
}
export function glyphStyles() {
  const mark = svg(40, `<path fill="white" d="${emblem.body}"/><path fill="${emblem.orange}" d="${emblem.accent}"/>`)
  const fighter = svg(24, '<path fill="#b6cce4" d="M12 1 9.5 10 2 15l-1 5 8-3 3 3 3-3 8 3-1-5-7.5-5z"/><path d="m9 20 3 3 3-3z" fill="#ff9550"/>')
  const rules = [
    ...guideStyles(),
    mask('[data-sidebar-toggle]:not(:has([data-slot="sidebar.brand.mark"])) > [data-icon="dsw-icon-panel-left-outline-regular"]', outlines.panelClose),
    mask('[data-sidebar-toggle]:has([data-slot="sidebar.brand.mark"]) > [data-icon="dsw-icon-panel-left-outline-regular"]', outlines.panelOpen),
    mask('[data-sidebar-opener] [data-icon="dsw-icon-panel-left-outline-regular"]', outlines.panelOpen),
    mask('[data-sidebar-right-expand] [data-icon="dsw-icon-panel-left-outline-regular"]', outlines.panelOpen),
    // The resource panel supplies an unnamed layers SVG. Match only that
    // mark so newly pinned, third-party panel icons stay untouched.
    mask('[data-slot="sidebar.panellist"] > svg:has(> path[d^="m12 3 9 5-9 5-9-5"])', outlines.usage),
    // Stop is a rect, retry a named icon and sending a spinner. The single
    // filled path belongs to the native send arrow alone.
    mask('[data-composer-card] button[aria-busy="false"]:not([aria-haspopup]) > svg:not([data-icon]):has(> path:only-child[fill="currentColor"])', outlines.send),
    mask('[data-slot="conversation.view"] > :has([data-chat-flow]) > div > button:only-child > [data-icon="dsw-icon-chevron-down-outline-regular"]', outlines.bottom),
    mask('[data-slot="sidebar.session.row.leading"]:empty::before', outlines.chat),
    'html[data-orbital] [data-slot="sidebar.session.row.leading"]:empty::before{content:"";display:block;width:15px;height:15px;color:#8ca3be}',
    replace('[data-slot="sidebar.brand.mark"] > svg', `background:${mark};width:31px;height:31px;flex:none`),
    replace('[data-slot="conversation.hero.agentPreset"] [data-icon="dsw-icon-agent-preset-outline-regular"]', `background:${fighter}`),
    mask('[data-slot="sidebar.session.action"] [data-icon="dsw-icon-new-chat-outline-regular"]', outlines.new),
    mask('[data-composer-card] button[aria-haspopup="listbox"] [data-icon="dsw-icon-plus-outline-medium"]', outlines.attach),
  ]
  for (const [slot, glyphs] of Object.entries(icons)) {
    for (const [icon, key] of Object.entries(glyphs)) {
      rules.push(mask(`[data-slot="${slot}"] [data-icon="dsw-icon-${icon}"]`, outlines[key]))
    }
  }
  // A system high-contrast palette may suppress masks. Retain native glyphs.
  return `@media (forced-colors: none) {\n${rules.join('\n')}\n}`
}
