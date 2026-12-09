window.__ModuleLoader__.load({
  id: '@local/workspace-files-plus',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    /** Copy namespace registered below; also the slot's `locale` key. */
    const NS = 'workspaceFilesPlus'
    /** Page type registered in the right Sidebar. */
    const KIND = 'workspace-files-plus'
    /** Implementation identity: keys the body, the title, and the menu contribution. */
    const TAB_ID = '@local/workspace-files-plus'
    /** Route prefix served by this bundle's Host half. */
    const ROUTE = '/dsh-workspace-files-plus'
    /** Menu target family owned by this plugin; nothing else contributes to it. */
    const MENU_TARGET = 'workspaceFilesEntry'
    /** Native file drags carry this; internal moves carry the plugin's own type. */
    const DRAG_TYPE = 'application/x-dsh-workspace-files'

    const zh = {
      'tab.title': '文件+',
      'select.all': '全选', 'select.none': '取消全选', 'select.reference': '引用', 'move.title': '移动到…', 'move.back': '返回', 'move.confirm': '移动到此处', 'move.new': '新建文件夹', 'edit.confirm': '确定', 'move.partial': '已移动 {n} 项，{left} 项未移动：{reason}',
      'time.locale': 'zh-CN',
      'guide.title': '工作区文件（增强）',
      'guide.description': '上传、新建、移动、重命名与批量下载',
      'toolbar.root': '工作区目录',
      'toolbar.newFile': '新建文件',
      'toolbar.newFolder': '新建文件夹',
      'toolbar.upload': '上传文件',
      'toolbar.uploadFolder': '上传文件夹',
      'toolbar.refresh': '刷新',
      'toolbar.collapse': '全部折叠',
      'folder.empty': '空文件夹',
      'a11y.expand': '展开 {name}',
      'a11y.collapse': '折叠 {name}',
      'status.items': '{n} 项',
      'status.selected': '已选 {n} 项',
      'status.truncated': '仅显示前 {n} 项',
      'status.truncatedHint': '服务器一次最多列出 5000 项；在子文件夹中查看其余内容。',
      'state.loading': '正在读取…',
      'state.empty': '此文件夹为空',
      'state.emptyHint': '在空白处右键可上传或新建',
      'state.error': '无法读取此文件夹。',
      'state.retry': '重试',
      'state.noWorkspace': '此会话还没有工作区目录。',
      'field.name': '名称',
      'field.createFile': '新建文件',
      'field.createFolder': '新建文件夹',
      'field.rename': '重命名',
      'menu.reference': '引用到聊天',
      'menu.download': '下载',
      'menu.rename': '重命名',
      'menu.remove': '删除',
      'menu.newFile': '新建文件',
      'menu.newFolder': '新建文件夹',
      'menu.upload': '上传文件',
      'menu.uploadFolder': '上传文件夹',
      'menu.refresh': '刷新',
      'confirm.title': '删除',
      'confirm.one': '确定删除“{name}”？此操作无法撤销。',
      'confirm.many': '确定删除这 {n} 项？此操作无法撤销。',
      'confirm.cancel': '取消',
      'confirm.remove': '删除',
      'drop.into': '移动到 {name}',
      'drop.upload': '上传到 {name}',
      'drop.samePlace': '已在此文件夹',
      'meta.file': '文件',
      'meta.folder': '文件夹',
      'meta.other': '其他',
      'meta.size': '大小',
      'meta.modified': '修改时间',
      'notice.referenced': '已插入引用',
      'notice.copied': '无法写入输入框，引用已复制到剪贴板',
      'notice.downloading': '正在下载…',
      'notice.uploading': '正在上传 {name}（{percent}%）',
      'notice.uploaded': '已上传 {n} 个文件',
      'notice.uploadFailed': '上传失败：{name}',
      'notice.moved': '已移动 {n} 项',
      'notice.moveSkipped': '有 {n} 项未移动：{reason}',
      'notice.renamed': '已重命名',
      'notice.removed': '已删除 {n} 项',
      'notice.created': '已创建',
      'notice.failed': '操作失败',
      'reason.exists': '同名项已存在',
      'reason.intoItself': '不能移动到自身内部',
      'reason.invalidPath': '路径不允许',
      'reason.link': '符号链接不受支持',
      'reason.other': '被文件系统拒绝',
      'reason.missing': '该项已不存在',
      'reason.readOnly': '当前会话为只读模式',
      'reason.tooLarge': '超出大小限制',
      'notice.removeFailed': '有 {n} 项未删除：{reason}',
      'notice.removePartial': '已删除 {n} 项，{left} 项未删除',
    }

    const en = {
      'tab.title': 'Files+',
      'select.all': 'Select all', 'select.none': 'Deselect all', 'select.reference': 'Reference', 'move.title': 'Move to…', 'move.back': 'Back', 'move.confirm': 'Move here', 'move.new': 'New folder', 'edit.confirm': 'Confirm', 'move.partial': 'Moved {n}; {left} not moved: {reason}',
      'time.locale': 'en-US',
      'guide.title': 'Workspace files (enhanced)',
      'guide.description': 'Upload, create, move, rename, and download in bulk',
      'toolbar.root': 'Workspace root',
      'toolbar.newFile': 'New file',
      'toolbar.newFolder': 'New folder',
      'toolbar.upload': 'Upload files',
      'toolbar.uploadFolder': 'Upload folder',
      'toolbar.refresh': 'Refresh',
      'toolbar.collapse': 'Collapse all',
      'folder.empty': 'Empty folder',
      'a11y.expand': 'Expand {name}',
      'a11y.collapse': 'Collapse {name}',
      'status.items': '{n} items',
      'status.selected': '{n} selected',
      'status.truncated': 'Showing the first {n} items',
      'status.truncatedHint': 'The server lists at most 5000 entries at a time; open a subfolder to see the rest.',
      'state.loading': 'Reading…',
      'state.empty': 'This folder is empty',
      'state.emptyHint': 'Right-click the empty space to upload or create',
      'state.error': 'This folder could not be read.',
      'state.retry': 'Retry',
      'state.noWorkspace': 'This session has no workspace directory.',
      'field.name': 'Name',
      'field.createFile': 'New file',
      'field.createFolder': 'New folder',
      'field.rename': 'Rename',
      'menu.reference': 'Reference in chat',
      'menu.download': 'Download',
      'menu.rename': 'Rename',
      'menu.remove': 'Delete',
      'menu.newFile': 'New file',
      'menu.newFolder': 'New folder',
      'menu.upload': 'Upload files',
      'menu.uploadFolder': 'Upload folder',
      'menu.refresh': 'Refresh',
      'confirm.title': 'Delete',
      'confirm.one': 'Delete “{name}”? This cannot be undone.',
      'confirm.many': 'Delete these {n} items? This cannot be undone.',
      'confirm.cancel': 'Cancel',
      'confirm.remove': 'Delete',
      'drop.into': 'Move to {name}',
      'drop.upload': 'Upload into {name}',
      'drop.samePlace': 'Already in this folder',
      'meta.file': 'File',
      'meta.folder': 'Folder',
      'meta.other': 'Other',
      'meta.size': 'Size',
      'meta.modified': 'Modified',
      'notice.referenced': 'Reference inserted',
      'notice.copied': 'The composer could not take it; the reference is on the clipboard',
      'notice.downloading': 'Downloading…',
      'notice.uploading': 'Uploading {name} ({percent}%)',
      'notice.uploaded': 'Uploaded {n} files',
      'notice.uploadFailed': 'Upload failed: {name}',
      'notice.moved': 'Moved {n} items',
      'notice.moveSkipped': '{n} items were not moved: {reason}',
      'notice.renamed': 'Renamed',
      'notice.removed': 'Deleted {n} items',
      'notice.created': 'Created',
      'notice.failed': 'The operation failed',
      'reason.exists': 'the name is taken',
      'reason.intoItself': 'a folder cannot move into itself',
      'reason.invalidPath': 'the path is not allowed',
      'reason.link': 'symbolic links are not supported',
      'reason.other': 'the filesystem refused',
      'reason.missing': 'it no longer exists',
      'reason.readOnly': 'this Session is read-only',
      'reason.tooLarge': 'it exceeds the size limit',
      'notice.removeFailed': '{n} items were not deleted: {reason}',
      'notice.removePartial': 'Deleted {n} items; {left} were not',
    }

    // ---- small pure helpers -------------------------------------------------

    /** Join one workspace-relative directory and one relative path. */
    const joinPath = (dir, path) => (dir === '' ? path : path === '' ? dir : `${dir}/${path}`)

    /** Drop the last `/`-separated segment. */
    const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

    /** Last `/`-separated segment. */
    const baseName = path => (path.includes('/') ? path.slice(path.lastIndexOf('/') + 1) : path)

    /** DOM id of one row, stable per name so the listbox can point at its active row. */
    const rowId = name => `wfp-row-${encodeURIComponent(name)}`

    /** Component-encoded `dsh-resource://file/session/…` address of one entry. */
    const fileAddress = (sessionId, path) => `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${
      path.split('/').map(segment => encodeURIComponent(segment).replace(/%3A/gi, ':')).join('/')}`

    /** Human-readable byte size. */
    const sizeText = bytes => {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return ''
      if (bytes < 1024) return `${bytes} B`
      const units = ['KB', 'MB', 'GB', 'TB']
      let value = bytes / 1024
      let unit = 0
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit += 1
      }
      return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
    }

    /** Local date and time of one modification instant, in the interface language. */
    const timeText = (ms, locale) => {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
      const date = new Date(ms)
      const sameYear = date.getFullYear() === new Date().getFullYear()
      // The interface language owns the date format, not the browser's locale.
      return new Intl.DateTimeFormat(locale, sameYear
        ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
    }

    /** Full date and time of one modification instant, for the row tooltip. */
    const fullTimeText = (ms, locale) => (typeof ms === 'number' && Number.isFinite(ms)
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))
      : '')

    /** Full tooltip text for one row: kind, size, modification time, and path. */
    const rowTooltip = (row, t) => {
      const kind = row.kind === 'dir' ? t('meta.folder') : row.kind === 'file' ? t('meta.file') : t('meta.other')
      const parts = [kind]
      if (row.kind === 'file') parts.push(`${t('meta.size')} ${sizeText(row.size)}`)
      parts.push(`${t('meta.modified')} ${fullTimeText(row.mtime, t('time.locale'))}`)
      return `${row.name}\n${parts.join(' · ')}\n${row.path}`
    }

    /** `@path` mention text the composer's reference grammar understands. */
    const mention = (path, kind) => {
      const target = kind === 'dir' ? `${path}/` : path
      if (/[\u0000-\u001f\u007f-\u009f"]/u.test(target)) return undefined
      return /\s/u.test(target) ? `@"${target}"` : `@${target}`
    }

    // ---- HTTP client -------------------------------------------------------

    /** A refused route call, carrying the Host's machine-readable code. */
    class RouteError extends Error {
      /**
       * @param code - stable code from the Host, or `http-<status>`.
       * @param message - developer-facing text.
       */
      constructor(code, message) {
        super(message)
        this.code = code
      }
    }

    /** Build the error one failed response stands for, keeping its code. */
    const failureOf = async response => {
      let code = `http-${response.status}`
      let message = `HTTP ${response.status}`
      try {
        const body = await response.json()
        if (typeof body?.error?.code === 'string') code = body.error.code
        if (typeof body?.error?.message === 'string') message = body.error.message
      } catch {
        // A body that is not this plugin's JSON keeps the status-only text.
      }
      return new RouteError(code, message)
    }

    /** Localized wording for one refusal, falling back to the Host's own text. */
    const explain = (error, translate) => {
      switch (error?.code) {
        case 'exists': return translate('reason.exists')
        case 'into-itself': return translate('reason.intoItself')
        case 'invalid-path': return translate('reason.invalidPath')
        case 'symbolic-link': return translate('reason.link')
        case 'missing': return translate('reason.missing')
        case 'no-workspace': return translate('state.noWorkspace')
        case 'read-only': return translate('reason.readOnly')
        case 'too-large': return translate('reason.tooLarge')
        default: return error?.message ?? translate('notice.failed')
      }
    }

    /** One JSON request/reply for one Session; a failed reply throws with the Host's message. */
    const request = async (path, sessionId, { method = 'GET', body } = {}) => {
      // The Session rides in the query with any caller query, never in the body.
      const separator = path.includes('?') ? '&' : '?'
      const response = await fetch(`${ROUTE}${path}${separator}session=${encodeURIComponent(sessionId)}`, {
        method,
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      })
      if (!response.ok) throw await failureOf(response)
      return response.json()
    }

    /** The file name a download response proposes, preferring the UTF-8 form. */
    const downloadName = (response, fallback) => {
      const header = response.headers.get('content-disposition') ?? ''
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)
      if (encoded?.[1] !== undefined) {
        try {
          return decodeURIComponent(encoded[1])
        } catch {
          return fallback
        }
      }
      const plain = /filename="([^"]*)"/i.exec(header)
      return plain?.[1] === undefined || plain[1] === '' ? fallback : plain[1]
    }

    /** Save a response body through a temporary object URL. */
    const saveBlob = (blob, name) => {
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = name
      anchor.rel = 'noopener'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => { URL.revokeObjectURL(url) }, 10_000)
    }

    /** Upload one file with progress; resolves with the created path. */
    const uploadFile = (sessionId, destination, file, onProgress) => new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${ROUTE}/upload?session=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(destination)}`)
      xhr.responseType = 'text'
      xhr.upload.addEventListener('progress', event => {
        if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total)
      })
      xhr.addEventListener('load', () => {
        let body
        try {
          body = JSON.parse(xhr.responseText)
        } catch {
          body = undefined
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body)
        else reject(new Error(body?.error?.message ?? `HTTP ${xhr.status}`))
      })
      xhr.addEventListener('error', () => { reject(new Error('network')) })
      xhr.addEventListener('abort', () => { reject(new Error('aborted')) })
      xhr.send(file)
    })

    /** Every file a drag carries, walking dropped folders through the entry API. */
    const droppedFiles = async dataTransfer => {
      const items = [...(dataTransfer.items ?? [])]
      const entries = items
        .map(item => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
        .filter(entry => entry !== null)
      if (entries.length === 0) return [...dataTransfer.files].map(file => ({ file, relative: file.name }))
      const collected = []
      const walk = async (entry, prefix) => {
        if (entry.isFile) {
          const file = await new Promise((resolve, reject) => entry.file(resolve, reject))
          collected.push({ file, relative: joinPath(prefix, file.name) })
          return
        }
        if (!entry.isDirectory) return
        const reader = entry.createReader()
        const children = []
        // readEntries hands back batches until it returns an empty one.
        for (;;) {
          const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
          if (batch.length === 0) break
          children.push(...batch)
        }
        for (const child of children) await walk(child, joinPath(prefix, entry.name))
      }
      for (const entry of entries) await walk(entry, '')
      return collected
    }

    // ---- styles ------------------------------------------------------------

    const CSS = `
.wfp-page{display:flex;flex-direction:column;height:100%;min-height:0;position:relative;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsh-font-family-text-default);font-size:var(--dsh-content-font-size-secondary,13px);line-height:1.55}
.wfp-bar{display:flex;align-items:center;gap:2px;padding:6px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);flex:none}
.wfp-crumbs{display:flex;align-items:center;gap:1px;flex:1;min-width:0;overflow:hidden}
.wfp-crumbs>:last-child{flex-shrink:0}
.wfp-crumb{border:0;background:none;font:inherit;color:var(--dsw-alias-label-tertiary);padding:2px 4px;border-radius:var(--dsw-radius-sm);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:9em}
.wfp-crumb:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.wfp-crumb[aria-current=page]{color:var(--dsw-alias-label-primary);font-weight:500;cursor:default}
.wfp-crumb[aria-current=page]:hover{background:none}
.wfp-crumb[data-drop=true]{background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.wfp-sep{color:var(--dsw-alias-label-caption);flex:none}
.wfp-tools{display:flex;gap:1px;flex:none}
.wfp-tool{width:24px;height:24px;display:grid;place-items:center;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.wfp-tool:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.wfp-tool:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.wfp-tool:disabled{opacity:.4;cursor:default;background:none}
.wfp-list{flex:1;min-height:0;overflow:auto;padding:4px;outline:none}
.wfp-list:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.wfp-list[data-drop=true]{box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.wfp-row{display:flex;align-items:center;gap:6px;padding:5px 10px;border-radius:var(--dsw-radius-md);cursor:default;-webkit-user-select:none;user-select:none}
.wfp-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.wfp-row[data-selected=true]{background:var(--dsw-alias-interactive-bg-active)}
.wfp-row[data-active=true]{box-shadow:inset 0 0 0 1px var(--dsw-alias-border-selected)}
.wfp-row[data-dragging=true]{opacity:.45}
.wfp-row[data-drop=true]{background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.wfp-twisty{flex:none;width:14px;height:16px;display:grid;place-items:center;padding:0;border:0;background:none;color:var(--dsw-alias-label-caption);cursor:pointer;border-radius:2px}
button.wfp-twisty:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
button.wfp-twisty:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:0}
.wfp-ghost{display:flex;align-items:center;gap:8px;padding:2px 10px;color:var(--dsw-alias-label-caption);font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);-webkit-user-select:none;user-select:none}
.wfp-ghostRetry{font:inherit;font-size:inherit;color:var(--dsw-alias-label-secondary);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}
.wfp-glyph{flex:none;display:grid;place-items:center;color:var(--dsw-alias-label-tertiary)}
.wfp-row[data-kind=dir] .wfp-glyph{color:var(--dsw-alias-state-business-primary)}
.wfp-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wfp-meta{flex:none;color:var(--dsw-alias-label-caption);font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);white-space:nowrap;max-width:45%;overflow:hidden;text-overflow:ellipsis}
.wfp-input{flex:1;min-width:0;font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-selected);border-radius:var(--dsw-radius-sm);padding:1px 4px;outline:none}
.wfp-status{flex:none;display:flex;gap:8px;align-items:center;padding:4px 10px;border-top:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-caption);font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);min-height:26px}
.wfp-statusNotice{color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wfp-statusNotice[data-error=true]{color:var(--dsw-alias-state-error-primary)}
.wfp-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:32px 16px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.wfp-stateHint{color:var(--dsw-alias-label-caption);font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px)}
.wfp-stateAction{margin-top:4px;font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);padding:2px 10px;cursor:pointer}
.wfp-dialog{position:absolute;inset:0;display:grid;place-items:center;background:rgb(0 0 0 / 24%);padding:24px;z-index:2}
.wfp-dialogBox{background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);padding:14px;max-width:320px;display:flex;flex-direction:column;gap:10px;box-shadow:0 8px 24px rgb(0 0 0 / 18%)}
.wfp-dialogTitle{font-weight:600}
.wfp-dialogBody{color:var(--dsw-alias-label-secondary)}
.wfp-dialogActions{display:flex;justify-content:flex-end;gap:6px}
.wfp-button{font:inherit;padding:3px 12px;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);cursor:pointer}
.wfp-button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.wfp-button[data-danger=true]{background:var(--dsw-alias-state-error-primary);border-color:transparent;color:var(--dsw-alias-label-on-color)}
.wfp-button[data-danger=true]:hover{background:var(--dsw-alias-state-error-primary);filter:brightness(.92)}
.wfp-selectBar{justify-content:space-between;gap:8px}.wfp-selectBar>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wfp-check{flex:none;width:18px;height:18px;margin:0;accent-color:var(--dsw-alias-brand-primary)}
.wfp-bulk{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));flex:none;border-top:.5px solid var(--dsw-alias-border-l2);padding:4px 2px calc(4px + env(safe-area-inset-bottom,0px));background:var(--dsw-alias-bg-base)}
.wfp-bulk>button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:52px;min-width:0;border:0;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;padding:4px 0;cursor:pointer}.wfp-bulk>button:disabled{opacity:.4;cursor:default}.wfp-bulk>button>span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wfp-movePanel{position:absolute;inset:0;z-index:3;background:var(--dsw-alias-bg-base);display:flex;flex-direction:column;min-width:0;overflow:hidden}.wfp-moveHeader{display:flex;align-items:center;gap:8px;padding:8px;border-bottom:.5px solid var(--dsw-alias-border-l2)}.wfp-moveHeader>strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wfp-moveHeader .wfp-tool{width:44px;height:44px}.wfp-movePath{padding:12px;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);flex:none;max-height:25%;overflow:auto}.wfp-moveFolders{flex:1;min-height:0;overflow:auto;padding:4px 8px}.wfp-destination{width:100%;display:flex;align-items:center;gap:12px;min-height:48px;background:none;border:0;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;padding:8px;cursor:pointer}.wfp-destination>span{flex:1;min-width:0;overflow-wrap:anywhere}.wfp-editDialog{z-index:4}.wfp-editDialog .wfp-dialogBox{width:100%;box-sizing:border-box;min-width:0;max-height:100%;overflow:auto;overflow-wrap:anywhere}.wfp-editDialog .wfp-input{font-size:16px;padding:8px;min-height:24px}.wfp-editDialog .wfp-button,.wfp-selectBar .wfp-button{min-height:44px}.wfp-editDialog .wfp-statusNotice{white-space:normal;overflow-wrap:anywhere}
@media(pointer:coarse){.wfp-row{min-height:36px;touch-action:pan-y;-webkit-touch-callout:none}.wfp-twisty{position:relative}.wfp-twisty::before{content:'';position:absolute;inset:-12px -10px}.wfp-tool{height:40px;width:30px}.wfp-crumb{min-height:40px}.wfp-row .wfp-meta{max-width:30%}.wfp-dialog .wfp-button{min-height:44px}.wfp-status{flex-wrap:wrap}.wfp-statusNotice{white-space:normal;overflow-wrap:anywhere}}
`

    /** Install the stylesheet once for the plugin's lifetime. */
    const installStyles = () => {
      const tag = document.createElement('style')
      tag.dataset.plugin = TAB_ID
      tag.textContent = CSS
      document.head.append(tag)
      return () => { tag.remove() }
    }

    // ---- glyphs ------------------------------------------------------------

    /** One 16-px stroked glyph from path data. */
    function Glyph({ paths, size = 15 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, paths.map((d, index) => h('path', { key: index, d })))
    }

    const ICONS = {
      folder: ['M2 5.4a1 1 0 0 1 1-1h2.6l1.2 1.4H13a1 1 0 0 1 1 1v5.4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z'],
      file: ['M4 1.9h5.1L12 4.8v9.3H4z', 'M9 1.9v3h3'],
      filePlus: ['M4 1.9h5.1L12 4.8v9.3H4z', 'M9 1.9v3h3', 'M8 8v3M6.5 9.5h3'],
      folderPlus: ['M2 5.4a1 1 0 0 1 1-1h2.6l1.2 1.4H13a1 1 0 0 1 1 1v5.4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z', 'M8 7.6v3.2M6.4 9.2h3.2'],
      upload: ['M8 11.2V3.4M5.2 6.2 8 3.4l2.8 2.8M3 13h10'],
      folderUp: ['M2 5.4a1 1 0 0 1 1-1h2.6l1.2 1.4H13a1 1 0 0 1 1 1v5.4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z', 'M8 12V7.4M6.2 9.2 8 7.4l1.8 1.8'],
      refresh: ['M13.2 8a5.2 5.2 0 1 1-1.7-3.9', 'M13.4 2.4v2.6h-2.6'],
      twistyRight: ['M6.2 4.4 9.8 8l-3.6 3.6'],
      twistyDown: ['M4.4 6.2 8 9.8l3.6-3.6'],
      download: ['M8 2v8M5 7l3 3 3-3M3 13h10'],
      reference: ['M6 5H3v4h3V5zM13 5h-3v4h3V5z'],
      move: ['M2 8h11M10 5l3 3-3 3'],
      rename: ['M3 12l1-3 7-7 3 3-7 7z'],
      remove: ['M3 4h10M6 2h4M4 4l1 10h6l1-10'],
      collapseAll: ['M3.4 5.4 6 8 8.6 5.4', 'M3.4 10.6 6 8l2.6 2.6', 'M11.2 3.4v9.2'],
    }

    /**
     * Register the plugin: the stylesheet, the dictionaries, the page type, its
     * body and chip, and the entry menu.
     * @param ctx - the Client root context.
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      /** Mounted explorers, by Session: menu actions reach the live one. */
      const controllers = new Map()

      ctx.effect(() => installStyles(), 'workspace-files-plus: stylesheet')
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workspace-files-plus: dictionaries')

      /** The mounted controller for one Session, if its page is open. */
      const controllerOf = sessionId => controllers.get(sessionId)

      // ---- shared operations the menu and the page both run ----------------

      /**
       * Insert reference chips for the chosen entries into the Session composer.
       *
       * Chips go through the one public insertion face the composer exposes, so
       * typed text and existing chips survive; anything unexpected (no composer,
       * a refused span) falls back to the clipboard so the reference is not lost.
       * @param sessionId - Session whose composer receives the references.
       * @param entries - the chosen entries, with workspace-relative paths.
       */
      const referenceToChat = async (sessionId, entries) => {
        const tokens = entries
          .map(entry => ({ entry, text: mention(entry.path, entry.kind) }))
          .filter(candidate => candidate.text !== undefined)
        if (tokens.length === 0) {
          ctx.contextMenus.notify(t('notice.failed'))
          return false
        }
        const actx = ctx.sessions?.scope?.(sessionId)
        const input = actx === undefined ? undefined : actx.get('conversation')?.input.for(actx)
        try {
          if (input === undefined) throw new Error('no-composer')
          for (const { entry, text } of tokens) {
            // The caret, not the draft length: a chip is one unit in the
            // editor's detect text but its whole mention in the draft, so the
            // two lengths diverge as soon as one chip exists.
            const caret = input.captureInsertion?.() ?? input.actions?.captureInsertion?.()
            const state = input.state.getSnapshot()
            const span = caret === undefined
              ? { start: state.draft.length, end: state.draft.length, draftRev: state.draftRev }
              : caret
            // A separator is its own insertion so the chip's reference id stays
            // exactly the mention its owner can resolve when the draft reloads.
            if (state.draft !== '' && !/\s$/u.test(state.draft) && !input.insertText(' ', span)) {
              throw new Error('span-refused')
            }
            const at = input.captureInsertion?.() ?? input.actions?.captureInsertion?.() ?? span
            const inserted = input.insertReference({
              source: 'reference',
              ref: text,
              label: entry.kind === 'dir' ? `${baseName(entry.path)}/` : baseName(entry.path),
              appearance: entry.kind === 'dir' ? 'folder' : 'file',
              clipboardText: text,
            }, at)
            if (!inserted) throw new Error('span-refused')
          }
          input.focus()
          ctx.contextMenus.notify(t('notice.referenced'), true)
          return true
        } catch {
          try {
            await navigator.clipboard.writeText(tokens.map(token => token.text).join(' '))
            ctx.contextMenus.notify(t('notice.copied'), false)
            return false
          } catch {
            ctx.contextMenus.notify(t('notice.failed'))
            return false
          }
        }
      }

      /** Download one entry as-is, or several as one archive. */
      const downloadEntries = async (sessionId, entries) => {
        ctx.contextMenus.notify(t('notice.downloading'))
        try {
          if (entries.length === 1) {
            const response = await fetch(`${ROUTE}/download?session=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(entries[0].path)}`)
            if (!response.ok) throw await failureOf(response)
            const name = downloadName(response, baseName(entries[0].path))
            saveBlob(await response.blob(), name)
            return true
          }
          const response = await fetch(`${ROUTE}/archive?session=${encodeURIComponent(sessionId)}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ targets: entries.map(entry => entry.path) }),
          })
          if (!response.ok) throw await failureOf(response)
          saveBlob(await response.blob(), downloadName(response, 'workspace.zip'))
          return true
        } catch (error) {
          ctx.contextMenus.notify(`${t('notice.failed')}: ${explain(error, t)}`)
          return false
        }
      }

      /**
       * Actions for one right-click in this plugin's page.
       * @param value - captured target: the Session, the action directory, and the chosen entries.
       * @returns the menu rows for that target.
       */
      const actionsFor = value => {
        const { sessionId, dir, entries } = value
        const controller = controllerOf(sessionId)
        const single = entries.length === 1 ? entries[0] : undefined
        // A mutation in flight disables every row that would start another one.
        const off = controller?.busy?.() === true ? { disabled: true } : {}

        // The empty space of the tree: uploading and creating only.
        if (entries.length === 0) {
          return [
            { id: 'upload', label: t('menu.upload'), ...off, run: () => controller?.upload(dir) },
            { id: 'upload-folder', label: t('menu.uploadFolder'), ...off, run: () => controller?.uploadFolder(dir) },
            { id: 'new-file', label: t('menu.newFile'), separatorBefore: true, ...off, run: () => controller?.create(dir, 'file') },
            { id: 'new-folder', label: t('menu.newFolder'), ...off, run: () => controller?.create(dir, 'dir') },
            { id: 'refresh', label: t('menu.refresh'), separatorBefore: true, run: () => controller?.reload() },
          ]
        }

        const actions = [
          { id: 'reference', label: t('menu.reference'), run: () => referenceToChat(sessionId, entries) },
          { id: 'download', label: t('menu.download'), run: () => downloadEntries(sessionId, entries) },
        ]
        // Renaming is a one-entry operation; a bulk action needs one unambiguous name.
        if (single !== undefined) {
          actions.push({ id: 'rename', label: t('menu.rename'), separatorBefore: true, ...off, run: () => controller?.rename(single.path) })
        }
        actions.push({
          id: 'remove',
          label: t('menu.remove'),
          danger: true,
          separatorBefore: single === undefined,
          ...off,
          run: () => controller?.remove(entries.map(entry => entry.path)),
        })
        // A folder is also a destination: create and upload inside it directly.
        if (single !== undefined && single.kind === 'dir') {
          actions.push(
            { id: 'new-file', label: t('menu.newFile'), separatorBefore: true, ...off, run: () => controller?.create(single.path, 'file') },
            { id: 'new-folder', label: t('menu.newFolder'), ...off, run: () => controller?.create(single.path, 'dir') },
            { id: 'upload', label: t('menu.upload'), separatorBefore: true, ...off, run: () => controller?.upload(single.path) },
            { id: 'upload-folder', label: t('menu.uploadFolder'), ...off, run: () => controller?.uploadFolder(single.path) },
          )
        }
        return actions
      }

      ctx.effect(() => ctx.contextMenus.register({
        id: 'workspace-files-plus/entries',
        target: MENU_TARGET,
        order: 10,
        resolve: value => actionsFor(value),
      }), 'workspace-files-plus: entry menu')

      /**
       * The explorer page: a lazily loaded tree of the Session workspace.
       *
       * A folder expands in place instead of being entered, so the row itself
       * stays a drop target, a menu target, and a selected item while its
       * children are on screen. Every row carries its own workspace-relative
       * path, so no mutation can be aimed at a directory the listing no longer
       * belongs to.
       */
      function Explorer(props) {
        const { sessionId, useSessions, useTabInfo, t: translate } = props
        const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
        const { tab, panel } = useTabInfo()
        /** Folder path to its listing; the workspace root is `''` and is read first. */
        const [nodes, setNodes] = useState({})
        /** Open folders. The root is always open. */
        const [expanded, setExpanded] = useState(() => new Set(['']))
        /** Selected entry paths, in click order. */
        const [selection, setSelection] = useState([])
        const [selecting, setSelecting] = useState(false)
        const selectingRef = useRef(false)
        selectingRef.current = selecting
        const [moving, setMoving] = useState(null)
        const moveBackRef = useRef(null)
        const [editing, setEditing] = useState(null)
        const moveToken = useRef(0)
        const editToken = useRef(0)
        const gesture = useRef(null)
        const pointerType = useRef('mouse')
        const suppressUntil = useRef(0)
        const alive = useRef(true)
        const operation = useRef(false)
        const [active, setActive] = useState(undefined)
        const [anchor, setAnchor] = useState(undefined)
        const [draft, setDraft] = useState(null)
        const [dropTarget, setDropTarget] = useState(null)
        const [draggingRows, setDraggingRows] = useState(false)
        const [confirming, setConfirming] = useState(null)
        const [notice, setNotice] = useState(null)
        // Mutations are counted: two overlapping operations must not unlock the page
        // when the first one finishes.
        const [pending, setPending] = useState(0)
        const busy = pending > 0
        useEffect(() => { if (moving !== null && editing === null && !busy) moveBackRef.current?.focus() }, [editing, busy, moving?.directory])
        const beginWork = useCallback(() => setPending(count => count + 1), [])
        const endWork = useCallback(() => setPending(count => count - 1), [])
        // The menu resolver runs outside this render and reads the live flag.
        const busyRef = useRef(false)
        busyRef.current = busy
        // One draft commit at a time, even when Enter and blur race.
        const savingRef = useRef(false)
        const listRef = useRef(null)
        const fileInput = useRef(null)
        const folderInput = useRef(null)
        const pendingUploadDir = useRef('')
        /** Last read token per folder: a slow reply must not overwrite a newer one. */
        const tokens = useRef(new Map())
        /** The pending "a drag hovered this closed folder long enough" timer. */
        const hoverTimer = useRef(null)

        /** Show one transient line in the footer. */
        const say = useCallback((text, error = false) => {
          setNotice({ text, error, serial: Date.now() })
        }, [])

        useEffect(() => {
          if (notice === null) return undefined
          const timer = setTimeout(() => { setNotice(null) }, notice.error ? 8000 : 4000)
          return () => { clearTimeout(timer) }
        }, [notice])

        const cancelHold = () => { clearTimeout(gesture.current?.timer); gesture.current = null }
        useEffect(() => { alive.current = true; return () => { alive.current = false; cancelHold(); clearTimeout(hoverTimer.current); moveToken.current++; editToken.current++ } }, [])
        const finishSelection = () => { if (!alive.current) return; setSelecting(false); setSelection([]); setActive(undefined); setAnchor(undefined); listRef.current?.focus() }
        const toggleSelected = path => { if (busyRef.current) return; setSelection(current => current.includes(path) ? current.filter(p => p !== path) : [...current, path]); setActive(path) }
        const holdStart = (event, row) => {
          pointerType.current = event.pointerType || 'mouse'
          // A new physical press is not the synthetic click following a hold.
          suppressUntil.current = 0
          cancelHold()
          if (pointerType.current === 'mouse' || selectingRef.current || busyRef.current || event.isPrimary === false) return
          const pending = { x: event.clientX, y: event.clientY }
          pending.timer = setTimeout(() => {
            if (gesture.current !== pending || !alive.current) return
            gesture.current = null; suppressUntil.current = Date.now() + 1200
            setSelection([row.path]); setActive(row.path); setSelecting(true)
          }, 500)
          gesture.current = pending
        }
        const holdMove = event => { const g = gesture.current; if (g && Math.hypot(event.clientX - g.x, event.clientY - g.y) > 8) { cancelHold(); suppressUntil.current = Date.now() + 500 } }
        const rowClick = (event, row) => {
          if (Date.now() < suppressUntil.current) { event.preventDefault(); event.stopPropagation(); return }
          if (selectingRef.current) { toggleSelected(row.path); return }
          if (pointerType.current !== 'mouse') { if (!busyRef.current) openRow(row); return }
          clickRow(event, row.path)
        }

        /** Read one folder into the tree. */
        const readNode = useCallback(async directory => {
          if (cwd === undefined) return
          const token = (tokens.current.get(directory) ?? 0) + 1
          tokens.current.set(directory, token)
          setNodes(current => ({
            ...current,
            [directory]: {
              entries: current[directory]?.entries ?? [],
              phase: current[directory]?.entries === undefined ? 'loading' : 'refreshing',
            },
          }))
          try {
            const answer = await request(`/list?path=${encodeURIComponent(directory)}`, sessionId)
            if (tokens.current.get(directory) !== token) return
            setNodes(current => ({
              ...current,
              [directory]: {
                // Each row keeps the directory that produced it, so a listing can
                // never be joined with a path it does not belong to.
                entries: answer.entries.map(entry => ({ ...entry, path: joinPath(directory, entry.name) })),
                phase: 'ready',
                truncated: answer.truncated === true,
              },
            }))
          } catch (error) {
            if (tokens.current.get(directory) !== token) return
            setNodes(current => ({
              ...current,
              [directory]: {
                entries: current[directory]?.entries ?? [],
                phase: 'error',
                failure: error?.message ?? String(error),
              },
            }))
          }
        }, [cwd, sessionId])

        useEffect(() => { void readNode('') }, [readNode])

        /** Re-read the root and every open folder; what moved out stops rendering. */
        const refreshAll = useCallback(async () => {
          const targets = new Set(['', ...expanded])
          await Promise.all([...targets].map(directory => readNode(directory)))
        }, [expanded, readNode])

        useEffect(() => {
          if (tab?.actions?.bindCommands !== undefined) {
            return tab.actions.bindCommands({ refresh: () => { void refreshAll() } })
          }
          return undefined
        }, [tab, refreshAll])

        /** Open or close one folder. */
        const toggle = useCallback(target => {
          if (selectingRef.current) return
          const open = !expanded.has(target)
          setExpanded(current => {
            const next = new Set(current)
            if (open) next.add(target)
            else next.delete(target)
            return next
          })
          if (open && nodes[target] === undefined) void readNode(target)
        }, [expanded, nodes, readNode])

        /** Open one folder and every ancestor of it, loading what is missing. */
        const reveal = useCallback(folder => {
          const chain = ['']
          let walked = ''
          for (const part of folder.split('/')) {
            if (part === '') continue
            walked = joinPath(walked, part)
            chain.push(walked)
          }
          setExpanded(current => {
            const next = new Set(current)
            for (const item of chain) next.add(item)
            return next
          })
          for (const item of chain) if (nodes[item] === undefined) void readNode(item)
        }, [nodes, readNode])

        /** Close everything below the root. */
        const collapseAll = useCallback(() => { if (!selectingRef.current) setExpanded(new Set([''])) }, [])

        /**
         * Every line the tree puts on screen, in tree order: entries, the open
         * inline editor, and the placeholders a closed, empty, or refused folder
         * would otherwise leave invisible.
         */
        const lines = useMemo(() => {
          const out = []
          const walk = (directory, depth) => {
            const node = nodes[directory]
            if (node === undefined) return
            if (draft !== null && draft.mode !== 'rename' && draft.dir === directory) {
              out.push({ kind: 'draft', path: `${directory}\u0000draft`, depth })
            }
            for (const entry of node.entries) {
              out.push({ ...entry, depth })
              if (entry.kind !== 'dir' || !expanded.has(entry.path)) continue
              const child = nodes[entry.path]
              if (child === undefined) {
                out.push({ kind: 'loading', path: `${entry.path}\u0000loading`, depth: depth + 1, directory: entry.path })
                continue
              }
              if (child.phase === 'error') {
                out.push({ kind: 'failed', path: `${entry.path}\u0000failed`, depth: depth + 1, directory: entry.path, reason: child.failure })
                continue
              }
              if (child.entries.length === 0) {
                out.push({ kind: 'empty', path: `${entry.path}\u0000empty`, depth: depth + 1, directory: entry.path })
                continue
              }
              walk(entry.path, depth + 1)
            }
          }
          walk('', 0)
          return out
        }, [nodes, expanded, draft])

        /** The lines a click can select: placeholders and the editor are scenery. */
        const rows = useMemo(() => lines.filter(line => line.kind === 'file' || line.kind === 'dir'), [lines])

        /** Entries chosen right now, in tree order. */
        const chosen = useMemo(() => rows.filter(row => selection.includes(row.path)), [rows, selection])

        // A delete, a move, or a rename can remove rows that stay selected; drop
        // whatever the new listing no longer holds so no action can target it.
        useEffect(() => {
          const alive = new Set(rows.map(row => row.path))
          setSelection(current => (current.every(path => alive.has(path)) ? current : current.filter(path => alive.has(path))))
        }, [rows])

        /** The directory a toolbar action lands in: the active folder, else the active file's folder. */
        const focusDir = useMemo(() => {
          const target = rows.find(row => row.path === active)
          if (target === undefined) return ''
          return target.kind === 'dir' ? target.path : parentOf(target.path)
        }, [rows, active])

        /** Replace the selection and the range anchor with one row. */
        const selectOnly = useCallback(path => {
          setSelection([path])
          setAnchor(path)
          setActive(path)
        }, [])

        /** Extend the selection from the anchor to one row. */
        const extendTo = useCallback(path => {
          const order = rows.map(row => row.path)
          const from = anchor === undefined ? order.indexOf(path) : order.indexOf(anchor)
          const to = order.indexOf(path)
          if (from < 0 || to < 0) {
            setSelection([path])
            return
          }
          const [start, end] = from <= to ? [from, to] : [to, from]
          setSelection(order.slice(start, end + 1))
          setActive(path)
        }, [anchor, rows])

        /** Click semantics: plain, Shift range, or primary toggle. */
        const clickRow = useCallback((event, path) => {
          if (event.shiftKey) {
            extendTo(path)
            return
          }
          if (event.metaKey || event.ctrlKey) {
            setSelection(current => (current.includes(path) ? current.filter(item => item !== path) : [...current, path]))
            setAnchor(path)
            setActive(path)
            return
          }
          selectOnly(path)
        }, [extendTo, selectOnly])

        /** Open one row: a folder folds, a file opens beside the tree. */
        const openRow = useCallback(row => {
          if (row.kind === 'dir') {
            toggle(row.path)
            return
          }
          if (cwd === undefined) return
          const address = fileAddress(sessionId, row.path)
          try {
            if (panel.isFloating) tab.actions.openResource(address)
            else tab.actions.openResource(address, { paneId: panel.id })
          } catch {
            say(translate('notice.failed'), true)
          }
        }, [cwd, panel.id, panel.isFloating, say, sessionId, tab.actions, toggle, translate])

        /** Close the confirmation and hand the keyboard back to the tree. */
        const cancelConfirm = useCallback(() => {
          setConfirming(null)
          listRef.current?.focus()
        }, [])

        /** Ask before an irreversible delete. */
        const remove = useCallback(paths => {
          const names = paths.map(baseName)
          setConfirming({
            message: names.length === 1
              ? translate('confirm.one', { name: names[0] })
              : translate('confirm.many', { n: names.length }),
            run: async () => {
              if (operation.current || busyRef.current) return
              beginWork()
              try {
                operation.current = true
                const answer = { deleted: [], failed: [] }
                for (let i = 0; i < paths.length; i += 500) {
                  try { const batch = await request('/delete', sessionId, { method: 'POST', body: { targets: paths.slice(i, i + 500) } }); answer.deleted.push(...batch.deleted); answer.failed.push(...batch.failed) }
                  catch (error) { answer.failed.push(...paths.slice(i).map(path => ({ path, reason: error.code || 'failed' }))); break }
                }
                if (!alive.current) return
                if (answer.failed.length === 0) {
                  say(translate('notice.removed', { n: answer.deleted.length }))
                  if (selectingRef.current) finishSelection()
                } else {
                  // A partial delete still says what it managed, then what it could not.
                  say(answer.deleted.length === 0
                    ? translate('notice.removeFailed', { n: answer.failed.length, reason: explain({ code: answer.failed[0].reason }, translate) })
                    : translate('notice.removePartial', { n: answer.deleted.length, left: answer.failed.length }), true)
                }
                // Keep whatever survived selected, so a retry needs no research.
                setSelection(answer.failed.map(item => item.path))
                await refreshAll()
              } catch (error) {
                say(explain(error, translate), true)
              } finally {
                operation.current = false
                endWork()
              }
            },
          })
        }, [endWork, refreshAll, say, sessionId, translate])

        /** Move rows into one folder and report what the Host refused. */
        const moveInto = useCallback(async (paths, directory) => {
          const targets = paths.filter(target => parentOf(target) !== directory && target !== directory)
          if (targets.length === 0) {
            say(translate('drop.samePlace'))
            return
          }
          beginWork()
          try {
            const answer = await request('/move', sessionId, { method: 'POST', body: { targets, targetDir: directory } })
            if (answer.moved.length > 0) say(translate('notice.moved', { n: answer.moved.length }))
            if (answer.failed.length > 0) {
              // Name every distinct cause once instead of generalizing from the first.
              const reasons = [...new Set(answer.failed.map(item => explain({ code: item.reason }, translate)))]
              say(translate('notice.moveSkipped', { n: answer.failed.length, reason: reasons.join(' / ') }), true)
            }
            // Follow the move: the destination is open and holds the results.
            reveal(directory)
            await refreshAll()
          } catch (error) {
            say(explain(error, translate), true)
          } finally {
            endWork()
          }
        }, [endWork, refreshAll, reveal, say, sessionId, translate])

        /** Upload one batch of files under one destination folder. */
        const uploadBatch = useCallback(async (items, directory) => {
          if (items.length === 0) return
          beginWork()
          let done = 0
          // One redraw per changed integer percentage, not per progress event.
          let shownPercent = -1
          try {
            for (const item of items) {
              await uploadFile(sessionId, joinPath(directory, item.relative), item.file, ratio => {
                const percent = Math.round(ratio * 100)
                if (percent === shownPercent) return
                shownPercent = percent
                say(translate('notice.uploading', { name: item.file.name, percent }))
              })
              done += 1
            }
            say(translate('notice.uploaded', { n: done }))
          } catch (error) {
            const name = items[Math.min(done, items.length - 1)].file.name
            say(`${translate('notice.uploadFailed', { name })}: ${explain(error, translate)}`, true)
          } finally {
            reveal(directory)
            await refreshAll()
            endWork()
          }
        }, [endWork, refreshAll, reveal, say, sessionId, translate])

        /** Open the hidden picker; its change handler uploads into the recorded folder. */
        const pick = useCallback((kind, directory) => {
          pendingUploadDir.current = directory
          const input = kind === 'folder' ? folderInput.current : fileInput.current
          if (input === null) return
          input.value = ''
          input.click()
        }, [])

        /** Begin an inline create draft inside one folder. */
        const create = useCallback((directory, kind) => {
          reveal(directory)
          setDraft({ mode: kind === 'dir' ? 'create-dir' : 'create-file', dir: directory, value: '' })
          setSelection([])
        }, [reveal])

        /** Begin an inline rename draft for one entry. */
        const rename = useCallback(target => {
          setDraft({ mode: 'rename', target, value: baseName(target) })
        }, [])

        /** Commit the open draft: one create or one rename. */
        const commitDraft = useCallback(async () => {
          if (draft === null) return
          // Enter and the blur it causes can both arrive before the first request
          // settles; the second one must not create or rename the same name twice.
          if (savingRef.current) return
          savingRef.current = true
          const name = draft.value.trim()
          if (name === '') {
            // An empty name is a cancel, not a commit: release the guard too.
            savingRef.current = false
            setDraft(null)
            return
          }
          beginWork()
          try {
            if (draft.mode === 'rename') {
              await request('/rename', sessionId, { method: 'POST', body: { path: draft.target, name } })
              say(translate('notice.renamed'))
              setDraft(null)
              const renamed = joinPath(parentOf(draft.target), name)
              await refreshAll()
              setSelection([renamed])
              setActive(renamed)
            } else {
              const directory = draft.dir ?? ''
              await request('/create', sessionId, {
                method: 'POST',
                body: { dir: directory, name, kind: draft.mode === 'create-dir' ? 'dir' : 'file' },
              })
              say(translate('notice.created'))
              setDraft(null)
              reveal(directory)
              await refreshAll()
              setActive(joinPath(directory, name))
              setSelection([joinPath(directory, name)])
            }
          } catch (error) {
            say(explain(error, translate), true)
          } finally {
            savingRef.current = false
            endWork()
          }
        }, [beginWork, draft, endWork, refreshAll, reveal, say, sessionId, translate])

        /**
         * Open this plugin's menu at a pointer position for one target set.
         * @param event - the pointer event that asked for it.
         * @param targets - the entries the menu acts on.
         * @param dir - the directory creating and uploading land in; the toolbar focus by default.
         */
        const openMenu = useCallback((event, targets, dir = focusDir) => {
          event.preventDefault()
          event.stopPropagation()
          ctx.contextMenus.open(
            { kind: MENU_TARGET, value: { sessionId, cwd, dir, entries: targets } },
            { x: event.clientX, y: event.clientY },
          )
        }, [cwd, focusDir, sessionId])

        /** Right-click on a row: keep a selection that already holds it, else select only the row. */
        const rowMenu = useCallback((event, row) => {
          const holds = selection.includes(row.path)
          const picked = holds ? chosen : [row]
          if (!holds) selectOnly(row.path)
          // The clicked row decides where creating lands, not the previous focus.
          openMenu(event, picked.map(item => ({ name: item.name, kind: item.kind, path: item.path })),
            row.kind === 'dir' ? row.path : parentOf(row.path))
        }, [chosen, openMenu, selectOnly, selection])

        // The menu and the toolbar reach the live page through this controller.
        useEffect(() => {
          const controller = {
            reload: () => refreshAll(),
            busy: () => busyRef.current,
            reveal,
            selectOnly,
            rename,
            create,
            upload: directory => pick('file', directory),
            uploadFolder: directory => pick('folder', directory),
            remove,
          }
          controllers.set(sessionId, controller)
          return () => {
            if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
          }
        }, [create, pick, refreshAll, remove, rename, reveal, selectOnly, sessionId])

        /** Internal drag payload of the current selection. */
        const startDrag = useCallback((event, row) => {
          if (busyRef.current || selectingRef.current || pointerType.current !== 'mouse' || Date.now() < suppressUntil.current) {
            event.preventDefault()
            return
          }
          const paths = selection.includes(row.path) ? chosen.map(item => item.path) : [row.path]
          if (!selection.includes(row.path)) selectOnly(row.path)
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ paths }))
          event.dataTransfer.setData('text/plain', paths.join('\n'))
          setDraggingRows(true)
        }, [chosen, selectOnly, selection])

        /** Whether a drag carries local files rather than this plugin's own rows. */
        const isFileDrag = event => [...(event.dataTransfer?.types ?? [])].includes('Files')
        /**
         * Stop a local-file drag from reaching the shell's composer drop zone.
         *
         * That zone keeps a nested enter/leave counter and only clears its
         * overlay when it sees the drag end. This page handles the drop itself,
         * so the shell must never count the drag in the first place.
         */
        const claimDrag = useCallback((event) => {
          if (isFileDrag(event)) event.stopPropagation()
        }, [])
        /** One drop: internal rows move, native files upload, into `destination`. */
        const drop = useCallback(async (event, destination) => {
          // Always swallow the event: leaving it to the browser opens the local file.
          event.preventDefault()
          event.stopPropagation()
          // A drag the shell already counted before it reached this page has an
          // overlay up; the swallowed drop is the end of that drag, so say so.
          if (isFileDrag(event)) window.dispatchEvent(new Event('dragend'))
          clearTimeout(hoverTimer.current)
          setDropTarget(null)
          setDraggingRows(false)
          if (busyRef.current || selectingRef.current || moving !== null || editing !== null) return
          const internal = event.dataTransfer.getData(DRAG_TYPE)
          if (internal !== '') {
            try {
              const parsed = JSON.parse(internal)
              if (Array.isArray(parsed.paths) && parsed.paths.length > 0) await moveInto(parsed.paths, destination)
            } catch {
              say(translate('notice.failed'), true)
            }
            return
          }
          if ((event.dataTransfer.files?.length ?? 0) > 0 || (event.dataTransfer.items?.length ?? 0) > 0) {
            const items = await droppedFiles(event.dataTransfer)
            await uploadBatch(items, destination)
          }
        }, [moveInto, say, translate, uploadBatch, moving, editing])

        /** Highlight one drop host while a drag hovers it, without stealing the event. */
        const dragOver = useCallback((event, key, folder) => {
          if (busyRef.current || selectingRef.current) return
          const types = [...(event.dataTransfer?.types ?? [])]
          if (!types.includes(DRAG_TYPE) && !types.includes('Files')) return
          event.preventDefault()
          event.stopPropagation()
          event.dataTransfer.dropEffect = types.includes(DRAG_TYPE) ? 'move' : 'copy'
          setDropTarget(key)
          // Hovering a closed folder opens it, so a nested target is reachable
          // without dropping the drag first.
          clearTimeout(hoverTimer.current)
          if (folder === undefined || expanded.has(folder) || nodes[folder] !== undefined) return
          hoverTimer.current = setTimeout(() => { toggle(folder) }, 650)
        }, [expanded, nodes, toggle])

        /** Clear this host's highlight when the pointer really leaves it. */
        const dragLeave = useCallback((event, key) => {
          if (event.currentTarget.contains(event.relatedTarget)) return
          clearTimeout(hoverTimer.current)
          setDropTarget(current => (current === key ? null : current))
        }, [])

        /** Keyboard model of the tree: move, fold, open, rename, delete. */
        const onKeyDown = useCallback(event => {
          // An open editor or confirmation owns the keyboard.
          if (draft !== null || confirming !== null || moving !== null || editing !== null) return
          if (selecting) { if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); finishSelection() }; return }
          if (event.target?.closest?.('button,input')) return
          const order = rows.map(row => row.path)
          const index = active === undefined ? -1 : order.indexOf(active)
          const row = index < 0 ? undefined : rows[index]
          const step = delta => {
            if (order.length === 0) return
            const next = Math.max(0, Math.min(order.length - 1, index + delta))
            if (event.shiftKey) extendTo(order[next])
            else selectOnly(order[next])
          }
          // Going up a level is navigation: Backspace must never mean delete.
          if (event.key === 'Backspace' || (event.altKey && event.key === 'ArrowUp')) {
            event.preventDefault()
            if (row === undefined || !row.path.includes('/')) return
            const up = parentOf(row.path)
            if (row.kind === 'dir' && expanded.has(row.path)) toggle(row.path)
            selectOnly(up)
            return
          }
          if (event.key === 'ArrowDown') { event.preventDefault(); step(1) }
          else if (event.key === 'ArrowUp') { event.preventDefault(); step(-1) }
          else if (event.key === 'Home') { event.preventDefault(); if (order.length > 0) selectOnly(order[0]) }
          else if (event.key === 'End') { event.preventDefault(); if (order.length > 0) selectOnly(order[order.length - 1]) }
          else if (event.key === 'ArrowRight') {
            if (row === undefined) return
            event.preventDefault()
            // A closed folder opens; an open one steps into its first child.
            if (row.kind === 'dir' && !expanded.has(row.path)) toggle(row.path)
            else step(1)
          } else if (event.key === 'ArrowLeft') {
            if (row === undefined) return
            event.preventDefault()
            if (row.kind === 'dir' && expanded.has(row.path)) toggle(row.path)
            else if (row.path.includes('/')) selectOnly(parentOf(row.path))
          } else if (event.key === 'Enter') {
            if (row === undefined) return
            event.preventDefault()
            openRow(row)
          } else if (event.key === ' ') {
            if (row === undefined) return
            event.preventDefault()
            setSelection(items => (items.includes(row.path) ? items.filter(item => item !== row.path) : [...items, row.path]))
          } else if (event.key === 'Escape') {
            setSelection([])
            setDraft(null)
          } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault()
            setSelection(order)
          } else if (event.key === 'Delete') {
            if (selection.length === 0) return
            event.preventDefault()
            remove(selection)
          } else if (event.key === 'F2') {
            if (selection.length !== 1) return
            event.preventDefault()
            rename(selection[0])
          }
        }, [active, confirming, draft, moving, editing, selecting, expanded, extendTo, openRow, remove, rename, rows, selectOnly, selection, toggle])

        // Keep mobile flows local; desktop menu and inline rename remain unchanged.
        const topEntries = entries => entries.filter(entry => !entries.some(parent => parent.kind === 'dir' && entry.path.startsWith(parent.path + '/')))
        const runSelected = async action => {
          if (operation.current || busyRef.current || !chosen.length) return
          operation.current = true; beginWork()
          try {
            const entries = topEntries(chosen); let success = true
            for (let i = 0; i < entries.length; i += 500) { if (!await action(sessionId, entries.slice(i, i + 500))) { success = false; break } }
            if (success) finishSelection()
          } catch (error) { say(explain(error, translate), true) }
          finally { operation.current = false; endWork() }
        }
        const closeMove = () => { if (operation.current) return; moveToken.current++; setMoving(null); listRef.current?.focus() }
        const closeEdit = () => { if (operation.current) return; editToken.current++; setEditing(null); if (moving !== null) moveBackRef.current?.focus(); else listRef.current?.focus() }
        const browseMove = async (directory, entries) => {
          if (operation.current) return
          const token = ++moveToken.current
          setMoving({ directory, entries, phase: 'loading', folders: [] })
          try {
            const answer = await request('/list?path=' + encodeURIComponent(directory), sessionId)
            if (!alive.current || moveToken.current !== token) return
            const folders = answer.entries.filter(row => row.kind === 'dir').map(row => ({ ...row, path: joinPath(directory, row.name) })).filter(row => !entries.some(source => source.kind === 'dir' && (row.path === source.path || row.path.startsWith(source.path + '/'))))
            setMoving({ directory, entries, phase: 'ready', folders, truncated: answer.truncated })
          } catch (error) { if (alive.current && moveToken.current === token) setMoving({ directory, entries, folders: [], phase: 'error', error: explain(error, translate) }) }
        }
        const startMove = () => { if (busyRef.current || !chosen.length) return; const entries = topEntries(chosen); const parents = new Set(entries.map(row => parentOf(row.path))); void browseMove(parents.size === 1 ? parentOf(entries[0].path) : '', entries) }
        const submitMove = async () => {
          if (!moving || moving.phase !== 'ready' || operation.current || busyRef.current) return
          const captured = moving
          const targets = captured.entries.filter(row => parentOf(row.path) !== captured.directory).map(row => row.path)
          if (!targets.length) return
          operation.current = true; beginWork(); let moved = [], failed = []
          try {
            // The Host processes at most 500 targets per request.
            for (let i = 0; i < targets.length; i += 500) {
              const batch = targets.slice(i, i + 500)
              try { const answer = await request('/move', sessionId, { method: 'POST', body: { targets: batch, targetDir: captured.directory } }); moved.push(...answer.moved); failed.push(...answer.failed) }
              catch (error) { failed.push(...targets.slice(i).map(path => ({ path, reason: error.code || 'failed' }))); break }
            }
            if (!alive.current) return
            moveToken.current++; setMoving(null)
            if (!failed.length) { say(translate('notice.moved', { n: moved.length })); finishSelection() }
            else { setSelection(failed.map(row => row.path)); say(translate('move.partial', { n: moved.length, left: failed.length, reason: [...new Set(failed.map(row => explain({ code: row.reason }, translate)))].join(' / ') }), true) }
            await refreshAll()
          } finally { operation.current = false; endWork() }
        }
        const submitEdit = async () => {
          if (!editing || !editing.value.trim() || operation.current || busyRef.current) return
          const captured = editing, token = ++editToken.current, name = captured.value.trim()
          operation.current = true; beginWork()
          try {
            if (captured.kind === 'rename') await request('/rename', sessionId, { method: 'POST', body: { path: captured.target, name } })
            else await request('/create', sessionId, { method: 'POST', body: { dir: captured.directory, name, kind: 'dir' } })
            if (!alive.current || editToken.current !== token) return
            setEditing(null)
            if (captured.kind === 'rename') { finishSelection(); await refreshAll(); setActive(joinPath(parentOf(captured.target), name)); say(translate('notice.renamed')) }
            else { operation.current = false; await browseMove(joinPath(captured.directory, name), captured.entries) }
          } catch (error) { if (alive.current && editToken.current === token) setEditing(current => current && ({ ...current, error: explain(error, translate) })) }
          finally { operation.current = false; endWork() }
        }
        const modalKeys = close => event => {
          event.stopPropagation()
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
          if (event.key !== 'Tab') return
          const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
          const first = controls[0], last = controls[controls.length - 1]
          if (!first) { event.preventDefault(); return }
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }

        /**
         * The inline editor shared by both creates and rename.
         * @param mode - which wording the field uses.
         * @returns the input element.
         */
        const draftEditor = mode => h('input', {
          className: 'wfp-input',
          autoFocus: true,
          value: draft.value,
          placeholder: translate(mode === 'create-dir' ? 'field.createFolder' : mode === 'rename' ? 'field.rename' : 'field.createFile'),
          'aria-label': translate(mode === 'create-dir' ? 'field.createFolder' : mode === 'rename' ? 'field.rename' : 'field.createFile'),
          onChange: event => setDraft(current => ({ ...current, value: event.target.value })),
          onClick: event => event.stopPropagation(),
          onKeyDown: event => {
            if (event.key === 'Enter') { event.preventDefault(); void commitDraft() }
            else if (event.key === 'Escape') { event.preventDefault(); setDraft(null) }
          },
          // Leaving a non-empty draft saves it: silently dropping typed text reads
          // as "the entry was created".
          onBlur: () => { void commitDraft() },
        })

        /** Indentation shared by rows, placeholders, and the editor. */
        const indent = depth => ({ paddingLeft: `${6 + depth * 15}px` })

        /** One row of the tree. */
        const renderRow = row => {
          const isFolder = row.kind === 'dir'
          const open = isFolder && expanded.has(row.path)
          const renaming = draft !== null && draft.mode === 'rename' && draft.target === row.path
          const selected = selection.includes(row.path)
          return h('div', {
            key: row.path,
            className: 'wfp-row',
            role: 'treeitem',
            'aria-level': row.depth + 1,
            'data-kind': row.kind,
            'data-entry': row.name,
            'data-selected': selected,
            'data-active': active === row.path,
            'data-drop': dropTarget === row.path,
            'data-dragging': draggingRows && selected,
            'aria-selected': selected,
            'aria-expanded': isFolder ? open : undefined,
            style: indent(row.depth),
            id: rowId(row.path),
            title: rowTooltip(row, translate),
            draggable: !renaming && !selecting,
            onPointerDown: event => { if (!renaming) holdStart(event, row) },
            onPointerMove: holdMove,
            onPointerUp: cancelHold,
            onPointerLeave: cancelHold,
            onPointerCancel: () => { cancelHold(); suppressUntil.current = Date.now() + 500 },
            onTouchStart: () => { if (pointerType.current === 'mouse') pointerType.current = 'touch' },
            onMouseDown: () => { if (!renaming) listRef.current?.focus() },
            onClick: event => { if (!renaming) rowClick(event, row) },
            onDoubleClick: () => { if (!renaming && !selecting && pointerType.current === 'mouse') openRow(row) },
            onContextMenu: event => { if (selecting || pointerType.current !== 'mouse' || Date.now() < suppressUntil.current) { event.preventDefault(); event.stopPropagation(); return }; if (!renaming) rowMenu(event, row) },
            onDragStart: event => startDrag(event, row),
            onDragEnd: () => { clearTimeout(hoverTimer.current); setDraggingRows(false); setDropTarget(null) },
            ...(isFolder ? {
              onDragOver: event => dragOver(event, row.path, row.path),
              onDragLeave: event => dragLeave(event, row.path),
              onDrop: event => { void drop(event, row.path) },
            } : {}),
          },
          selecting ? h('input', { type: 'checkbox', className: 'wfp-check', checked: selected, disabled: busy, 'aria-label': row.name, onClick: event => event.stopPropagation(), onChange: () => toggleSelected(row.path) }) : null,
          // A folder's chevron is its own target, so the row itself stays a label.
          h(isFolder ? 'button' : 'span', {
            className: 'wfp-twisty',
            ...(isFolder ? {
              type: 'button',
              tabIndex: -1,
              'aria-label': translate(open ? 'a11y.collapse' : 'a11y.expand', { name: row.name }),
              title: translate(open ? 'a11y.collapse' : 'a11y.expand', { name: row.name }),
              disabled: selecting,
              onClick: event => { event.stopPropagation(); if (Date.now() >= suppressUntil.current) toggle(row.path) },
            } : { 'aria-hidden': true }),
          }, isFolder ? h(Glyph, { paths: open ? ICONS.twistyDown : ICONS.twistyRight, size: 12 }) : null),
          h('span', { className: 'wfp-glyph' }, h(Glyph, { paths: isFolder ? ICONS.folder : ICONS.file })),
          renaming ? draftEditor('rename') : h('span', { className: 'wfp-name' }, row.name),
          h('span', { className: 'wfp-meta' }, isFolder
            ? timeText(row.mtime, translate('time.locale'))
            : `${sizeText(row.size)} · ${timeText(row.mtime, translate('time.locale'))}`))
        }

        /** A placeholder line: a folder still loading, one that is empty, or one refused. */
        const renderGhost = row => {
          const text = row.kind === 'loading'
            ? translate('state.loading')
            : row.kind === 'empty' ? translate('folder.empty') : translate('state.error')
          return h('div', {
            key: row.path,
            className: 'wfp-ghost',
            'data-kind': row.kind,
            style: indent(row.depth),
          },
          h('span', null, text),
          row.kind === 'failed'
            ? h('button', {
              type: 'button',
              className: 'wfp-ghostRetry',
              onClick: () => { void readNode(row.directory) },
            }, translate('state.retry'))
            : null)
        }

        /** The destination a drag currently hovers, as a human label. */
        const dropHint = dropTarget === null
          ? undefined
          : translate(draggingRows ? 'drop.into' : 'drop.upload', {
            name: dropTarget === '' ? t('toolbar.root') : baseName(dropTarget),
          })

        /** Breadcrumb from the workspace root down to the folder toolbar actions land in. */
        const crumbs = [{ label: t('toolbar.root'), path: '' }]
        let walked = ''
        for (const part of focusDir.split('/')) {
          if (part === '') continue
          walked = joinPath(walked, part)
          crumbs.push({ label: part, path: walked })
        }

        const root = nodes['']
        return h('div', {
          className: 'wfp-page',
          'data-workspace-files-plus': '',
          'data-selecting': selecting,
          // Claim the drag before the shell's composer drop zone sees it: that
          // zone counts enters and leaves, and a drop this page swallows would
          // leave its "drop files here" overlay up until the next reload.
          onDragEnter: claimDrag,
          // Anywhere the pointer can drop inside this page targets the workspace
          // root; without this the browser would open a dropped local file.
          onDragOver: event => dragOver(event, '', undefined),
          onDrop: event => { void drop(event, '') },
        },
        selecting ? h('div', { className: 'wfp-bar wfp-selectBar' },
          h('button', { type: 'button', className: 'wfp-button', disabled: busy, onClick: finishSelection }, translate('confirm.cancel')),
          h('span', { role: 'status' }, translate('status.selected', { n: selection.length })),
          h('button', { type: 'button', className: 'wfp-button', disabled: busy, onClick: () => setSelection(selection.length === rows.length ? [] : rows.map(row => row.path)) }, translate(selection.length === rows.length && rows.length > 0 ? 'select.none' : 'select.all')))
        : h('div', { className: 'wfp-bar' },
          h('nav', { className: 'wfp-crumbs', 'aria-label': t('toolbar.root') },
            crumbs.map((crumb, index) => {
              const last = index === crumbs.length - 1
              return h(React.Fragment, { key: crumb.path },
                index > 0 ? h('span', { className: 'wfp-sep', 'aria-hidden': true }, '/') : null,
                h('button', {
                  type: 'button',
                  className: 'wfp-crumb',
                  'aria-current': last ? 'page' : undefined,
                  title: crumb.path === '' ? cwd : joinPath(cwd, crumb.path),
                  onClick: () => {
                    reveal(crumb.path)
                    if (crumb.path === '') setSelection([])
                    else selectOnly(crumb.path)
                  },
                }, crumb.label))
            })),
          h('div', { className: 'wfp-tools' },
            h('button', {
              type: 'button', className: 'wfp-tool', title: t('toolbar.newFile'), 'aria-label': t('toolbar.newFile'),
              disabled: busy, onClick: () => create(focusDir, 'file'),
            }, h(Glyph, { paths: ICONS.filePlus })),
            h('button', {
              type: 'button', className: 'wfp-tool', title: t('toolbar.newFolder'), 'aria-label': t('toolbar.newFolder'),
              disabled: busy, onClick: () => create(focusDir, 'dir'),
            }, h(Glyph, { paths: ICONS.folderPlus })),
            h('button', {
              type: 'button', className: 'wfp-tool', title: t('toolbar.upload'), 'aria-label': t('toolbar.upload'),
              disabled: busy, onClick: () => pick('file', focusDir),
            }, h(Glyph, { paths: ICONS.upload })),
            h('button', {
              type: 'button', className: 'wfp-tool', title: t('toolbar.uploadFolder'), 'aria-label': t('toolbar.uploadFolder'),
              disabled: busy, onClick: () => pick('folder', focusDir),
            }, h(Glyph, { paths: ICONS.folderUp })),
            h('button', {
              type: 'button', className: 'wfp-tool', title: t('toolbar.collapse'), 'aria-label': t('toolbar.collapse'),
              disabled: busy, onClick: collapseAll,
            }, h(Glyph, { paths: ICONS.collapseAll })),
            h('button', {
              type: 'button', className: 'wfp-tool', title: t('toolbar.refresh'), 'aria-label': t('toolbar.refresh'),
              disabled: busy, onClick: () => { void refreshAll() },
            }, h(Glyph, { paths: ICONS.refresh })))),
        h('div', {
          className: 'wfp-list',
          ref: listRef,
          role: 'tree',
          tabIndex: 0,
          'aria-multiselectable': true,
          'aria-activedescendant': active === undefined ? undefined : rowId(active),
          'aria-label': cwd ?? translate('state.noWorkspace'),
          'data-drop': dropTarget === '',
          onKeyDown,
          onScroll: cancelHold,
          onClick: event => { if (!selecting && event.target === event.currentTarget) setSelection([]) },
          onContextMenu: event => {
            if (selecting || pointerType.current !== 'mouse') { event.preventDefault(); return }
            if (event.target !== event.currentTarget && event.target.closest?.('.wfp-row') !== null) return
            openMenu(event, [])
          },
          onDragOver: event => dragOver(event, '', undefined),
          onDragLeave: event => dragLeave(event, ''),
          onDrop: event => { void drop(event, '') },
        },
        root === undefined
          ? h('div', { className: 'wfp-state' }, translate('state.loading'))
          : root.phase === 'error' && root.entries.length === 0
            ? h('div', { className: 'wfp-state' },
              h('span', null, translate('state.error')),
              root.failure === undefined ? null : h('span', { className: 'wfp-stateHint' }, root.failure),
              h('button', { type: 'button', className: 'wfp-stateAction', onClick: () => { void readNode('') } }, translate('state.retry')))
            : rows.length === 0 && lines.length === 0
              ? h('div', { className: 'wfp-state' },
                h('span', null, translate('state.empty')),
                h('span', { className: 'wfp-stateHint' }, translate('state.emptyHint')))
              : lines.map(line => line.kind === 'file' || line.kind === 'dir'
                ? renderRow(line)
                : line.kind === 'draft'
                  ? h('div', {
                    key: line.path,
                    className: 'wfp-row',
                    'data-draft': draft.mode,
                    style: indent(line.depth),
                  },
                  h('span', { className: 'wfp-twisty', 'aria-hidden': true }),
                  h('span', { className: 'wfp-glyph' }, h(Glyph, { paths: draft.mode === 'create-dir' ? ICONS.folder : ICONS.file })),
                  draftEditor(draft.mode))
                  : renderGhost(line))),
        selecting ? h('div', { className: 'wfp-bulk' },
          ...[['reference', 'select.reference', () => runSelected(referenceToChat)], ['download', 'menu.download', () => runSelected(downloadEntries)], ['move', 'move.title', startMove], ['rename', 'menu.rename', () => setEditing({ kind: 'rename', target: chosen[0].path, value: chosen[0].name })], ['remove', 'menu.remove', () => remove(topEntries(chosen).map(row => row.path))]].map(([icon, label, action]) => h('button', { key: icon, type: 'button', disabled: busy || chosen.length === 0 || (icon === 'rename' && chosen.length !== 1), onClick: action }, h(Glyph, { paths: ICONS[icon] }), h('span', null, translate(label))))) : null,
        h('div', { className: 'wfp-status' },
          h('span', null, selection.length === 0
            ? translate('status.items', { n: rows.length })
            : translate('status.selected', { n: selection.length })),
          root?.truncated === true
            ? h('span', { title: translate('status.truncatedHint') }, translate('status.truncated', { n: root.entries.length }))
            : null,
          h('span', { style: { flex: 1 } }),
          dropHint === undefined ? null : h('span', { className: 'wfp-statusNotice' }, dropHint),
          notice === null ? null : h('span', { className: 'wfp-statusNotice', 'data-error': notice.error === true, role: 'status' }, notice.text)),
        moving === null ? null : h('div', { className: 'wfp-movePanel', role: 'dialog', 'aria-modal': editing === null, 'aria-label': translate('move.title'), onKeyDown: event => { if (editing === null) modalKeys(closeMove)(event) } },
          h('div', { className: 'wfp-moveHeader' },
            h('button', { type: 'button', className: 'wfp-button', autoFocus: true, ref: moveBackRef, disabled: busy, 'aria-label': translate('move.back'), onClick: () => moving.directory === '' ? closeMove() : void browseMove(parentOf(moving.directory), moving.entries) }, '‹'),
            h('strong', null, translate('move.title')),
            h('button', { type: 'button', className: 'wfp-tool', disabled: busy || moving.phase !== 'ready', 'aria-label': translate('move.new'), title: translate('move.new'), onClick: () => setEditing({ kind: 'folder', directory: moving.directory, entries: moving.entries, value: '' }) }, h(Glyph, { paths: ICONS.folderPlus })),
            h('button', { type: 'button', className: 'wfp-tool', disabled: busy || moving.phase !== 'ready' || moving.entries.every(row => parentOf(row.path) === moving.directory), 'aria-label': translate('move.confirm'), title: translate('move.confirm'), onClick: () => { void submitMove() } }, '✓')),
          h('div', { className: 'wfp-movePath' }, translate('toolbar.root') + (moving.directory ? ' / ' + moving.directory : '')),
          h('div', { className: 'wfp-moveFolders' }, moving.phase === 'loading' ? h('div', { role: 'status' }, translate('state.loading')) : moving.phase === 'error' ? h('div', { role: 'alert' }, moving.error, h('button', { type: 'button', className: 'wfp-button', onClick: () => { void browseMove(moving.directory, moving.entries) } }, translate('state.retry'))) : moving.folders.length ? moving.folders.map(folder => h('button', { type: 'button', key: folder.path, disabled: busy, className: 'wfp-destination', onClick: () => { void browseMove(folder.path, moving.entries) } }, h(Glyph, { paths: ICONS.folder }), h('span', null, folder.name), '›')) : h('div', null, translate('folder.empty')),
            moving.truncated ? h('div', { role: 'status' }, translate('status.truncatedHint')) : null)),
        editing === null ? null : h('div', { className: 'wfp-dialog wfp-editDialog', onKeyDown: modalKeys(closeEdit) },
          h('div', { className: 'wfp-dialogBox', role: 'dialog', 'aria-modal': true, 'aria-label': translate(editing.kind === 'rename' ? 'field.rename' : 'field.createFolder') },
            h('strong', null, translate(editing.kind === 'rename' ? 'field.rename' : 'field.createFolder')),
            h('input', { className: 'wfp-input', autoFocus: true, value: editing.value, disabled: busy, 'aria-label': translate('field.name'), 'aria-invalid': !!editing.error, onChange: event => setEditing(current => ({ ...current, value: event.target.value, error: undefined })), onKeyDown: event => { if (event.key === 'Enter' && !event.isComposing && !event.nativeEvent?.isComposing && event.keyCode !== 229) { event.preventDefault(); void submitEdit() } } }),
            editing.error ? h('div', { role: 'alert', className: 'wfp-statusNotice', 'data-error': true }, editing.error) : null,
            h('div', { className: 'wfp-dialogActions' }, h('button', { type: 'button', className: 'wfp-button', disabled: busy, onClick: closeEdit }, translate('confirm.cancel')), h('button', { type: 'button', className: 'wfp-button', disabled: busy || !editing.value.trim(), onClick: () => { void submitEdit() } }, translate('edit.confirm'))))),
        confirming === null ? null : h('div', {
          className: 'wfp-dialog',
          onKeyDown: event => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              cancelConfirm()
              return
            }
            if (event.key !== 'Tab') return
            // Keep Tab inside the dialog: it is a modal in intent, not in the DOM.
            const focusable = [...(event.currentTarget.querySelectorAll('button') ?? [])]
            if (focusable.length === 0) return
            const first = focusable[0]
            const last = focusable[focusable.length - 1]
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first.focus()
            }
          },
        },
        h('div', { className: 'wfp-dialogBox', role: 'dialog', 'aria-modal': true, 'aria-label': translate('confirm.title') },
          h('div', { className: 'wfp-dialogTitle' }, translate('confirm.title')),
          h('div', { className: 'wfp-dialogBody' }, confirming.message),
          h('div', { className: 'wfp-dialogActions' },
            // Focus starts on Cancel: a reflex Enter must not delete anything.
            h('button', { type: 'button', className: 'wfp-button', autoFocus: true, onClick: cancelConfirm }, translate('confirm.cancel')),
            h('button', {
              type: 'button',
              className: 'wfp-button',
              'data-danger': true,
              onClick: () => {
                const run = confirming.run
                setConfirming(null)
                void run()
              },
            }, translate('confirm.remove'))))),
        h('input', {
          ref: fileInput, type: 'file', multiple: true, hidden: true,
          onChange: event => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            void uploadBatch(files.map(file => ({ file, relative: file.name })), pendingUploadDir.current)
          },
        }),
        h('input', {
          ref: folderInput, type: 'file', multiple: true, hidden: true,
          webkitdirectory: '', directory: '',
          onChange: event => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            void uploadBatch(files.map(file => ({
              file,
              relative: file.webkitRelativePath === '' ? file.name : file.webkitRelativePath,
            })), pendingUploadDir.current)
          },
        }))
      }

      /**
       * The guide capsule's glyph: a folder with the upload arrow, on `currentColor`
       * so it inherits the capsule's ink in either theme.
       * @param props - rendered size and class from the guide.
       * @returns the folder glyph.
       */
      function FilesGlyph({ size = 22, className }) {
        return h('svg', {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className,
          'aria-hidden': true,
        },
        h('path', { d: 'M3 7.5A1.5 1.5 0 0 1 4.5 6h4l1.6 2h9.4A1.5 1.5 0 0 1 21 9.5v7A1.5 1.5 0 0 1 19.5 18h-15A1.5 1.5 0 0 1 3 16.5z' }),
        h('path', { d: 'M12 15.5v-4M10 13l2-2 2 2' }))
      }

      /** The tab chip's text. */
      function FilesTitle() {
        return h('span', null, t('tab.title'))
      }

      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: KIND,
        priority: 'extension',
        keepMounted: true,
        title: () => t('tab.title'),
        guide: [{
          id: 'workspace-files-plus',
          // Beside the builtin pages (files 10, terminal 20, browser 30) rather than after them.
          order: 15,
          icon: FilesGlyph,
          title: () => t('guide.title'),
          description: () => t('guide.description'),
        }],
      }), 'workspace-files-plus: page type')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS },
        Explorer,
      )), 'workspace-files-plus: page body')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab.title', key: TAB_ID },
        FilesTitle,
      )), 'workspace-files-plus: page title')
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'contextMenus', 'sessions', 'conversation'],
      apply,
    }
  },
})
