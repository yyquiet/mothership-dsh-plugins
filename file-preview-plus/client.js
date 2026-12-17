/**
 * Client half of the file preview plugin.
 *
 * DSH renders text, code, Markdown, images, PDF, and spreadsheets in the
 * browser already. Office documents are the gap: the built-in path asks the
 * Host to convert them to PDF, and this machine has no font files, so every
 * conversion fails with "No usable fonts were found". This plugin fills that
 * gap with a browser renderer instead — `@open-file-viewer`'s Office plugin
 * parses the bytes in the page, so layout never depends on Host fonts.
 *
 * It registers the Office family at `'extension'` priority: the document
 * registry lets an extension-band definition outrank a built-in one, which is
 * exactly the override this case needs.
 *
 * The same module adds the selection menu the preview surface was missing:
 * select text inside any preview, right-click (or use the temporary touch action), and add it to
 * the conversation together with the file, its page, and an optional comment.
 */
window.__ModuleLoader__.load({
  id: '@local/file-preview-plus',
  factory(require) {
    const React = require('react')
    const { useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    /** Locale namespace; also the slot's `locale` key. */
    const NS = 'filePreviewPlus'
    /** Implementation identity of the Office renderer. */
    const BODY_ID = '@local/file-preview-plus/office'
    /** Menu target family owned by this plugin; nothing else contributes to it. */
    const MENU_TARGET = 'filePreviewSelection'
    /** Route the Host half publishes the viewer stylesheet under, relative to the shell document. */
    const ROUTE = 'dsh-file-preview-plus'
    /** Formats the browser renderer takes over from the Host conversion path. */
    const OFFICE = [
      'doc', 'docx', 'docm', 'dot', 'dotx', 'dotm', 'rtf', 'odt', 'fodt', 'wps',
      'ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'ppsm', 'potx', 'potm', 'odp', 'fodp',
    ]
    /** Elements that mean "the pointer is inside a document preview". */
    const SURFACE = '[data-document-preview], [data-pdf-preview], [data-file-preview-plus]'
    /**
     * Elements that name the previewed file. The built-in frame publishes the
     * resource address it opened, so a selection inside a renderer this plugin
     * does not own can still be attributed; this plugin's own previews publish
     * the same address under their own attribute.
     */
    const ADDRESSED = '[data-file-preview-plus], [data-textpreview-url]'
    /** Attribute carrying the resource address of this plugin's own previews. */
    const ADDRESS = 'data-file-preview-plus'

    const zh = {
      'edit.saved': '已保存；若阅读内容未更新，请点原预览刷新。', 'edit.conflict': '文件已在外部修改，草稿已保留，请重新核对。', 'edit.readonly': '当前文件只读，无法保存。', 'edit.start': '编辑', 'edit.saving': '保存中…', 'edit.saveDirty': '保存 ·', 'edit.save': '保存', 'edit.source': '源码', 'edit.reader': '阅读', 'edit.loading': '读取编辑内容…', 'edit.discard': '放弃未保存的修改？', 'edit.preview': '实时预览', 'edit.discardDetail': '尚有修改未保存。放弃后将无法恢复。', 'edit.continue': '继续编辑', 'edit.discardAction': '放弃修改',
      'preview.title': '浏览器文档预览',
      'state.loading': '正在载入文档渲染器…',
      'state.failed': '这个文档无法在浏览器中渲染。',
      'state.retry': '重试',
      'state.noBytes': '正在读取文件…',
      'menu.copy': '复制',
      'menu.addToChat': '添加到对话',
      'dialog.title': '添加到对话',
      'dialog.placeholder': '添加可选评论…',
      'dialog.add': '添加到对话',
      'dialog.cancel': '取消',
      'dialog.file': '文件',
      'dialog.location': '位置',
      'dialog.page': '第 {n} 页',
      'dialog.comment': '评论',
      'notice.copied': '已复制选中内容',
      'notice.added': '已添加到对话',
      'notice.failed': '无法写入对话，已复制到剪贴板',
      'notice.noComposer': '当前没有可用的输入框，已复制到剪贴板',
    }

    const en = {
      'edit.saved': 'Saved. If the preview has not updated, use its reload button.', 'edit.conflict': 'The file changed externally; your draft is retained.', 'edit.readonly': 'This file is read-only; saving is unavailable.', 'edit.start': 'Edit', 'edit.saving': 'Saving…', 'edit.saveDirty': 'Save ·', 'edit.save': 'Save', 'edit.source': 'Source', 'edit.reader': 'Read', 'edit.loading': 'Loading editable contents…', 'edit.discard': 'Discard unsaved changes?', 'edit.preview': 'Live preview', 'edit.discardDetail': 'You have unsaved changes. Discarding cannot be undone.', 'edit.continue': 'Continue editing', 'edit.discardAction': 'Discard changes',
      'preview.title': 'Browser document preview',
      'state.loading': 'Loading the document renderer…',
      'state.failed': 'This document cannot be rendered in the browser.',
      'state.retry': 'Retry',
      'state.noBytes': 'Reading the file…',
      'menu.copy': 'Copy',
      'menu.addToChat': 'Add to chat',
      'dialog.title': 'Add to chat',
      'dialog.placeholder': 'Add an optional comment…',
      'dialog.add': 'Add to chat',
      'dialog.cancel': 'Cancel',
      'dialog.file': 'File',
      'dialog.location': 'Location',
      'dialog.page': 'Page {n}',
      'dialog.comment': 'Comment',
      'notice.copied': 'Selection copied',
      'notice.added': 'Added to the chat',
      'notice.failed': 'Could not write to the chat; copied to the clipboard instead',
      'notice.noComposer': 'No composer is available; copied to the clipboard instead',
    }

    // ---- paths and addresses ------------------------------------------------

    /** Last path segment of a `/`-separated path. */
    const baseName = path => path.slice(path.lastIndexOf('/') + 1)

    /**
     * Decode one file resource address.
     *
     * The Sidebar addresses every previewed file as
     * `dsh-resource://file/session/<sessionId>/<path>` (or `…/absolute/<path>`),
     * and both the built-in frame and this plugin's own preview publish that
     * address as an attribute — so the address, not a global side channel, is
     * where a selection learns which file it belongs to.
     * @param address - the attribute value.
     * @returns the Session and path, or `undefined` for an unknown address.
     */
    const addressOf = (address) => {
      const text = String(address ?? '')
      if (!text.startsWith('dsh-resource://file/')) return undefined
      const end = text.search(/[?#]/u)
      const parts = text.slice('dsh-resource://file/'.length, end === -1 ? undefined : end).split('/')
      try {
        if (parts[0] === 'session') {
          const [, sessionId, ...segments] = parts
          if (sessionId === undefined || sessionId === '' || segments.length === 0) return undefined
          return { sessionId: decodeURIComponent(sessionId), path: segments.map(decodeURIComponent).join('/') }
        }
        if (parts[0] === 'absolute') {
          const unc = parts[1] === '' && parts.length > 2
          const segments = (unc ? parts.slice(2) : parts.slice(1)).map(decodeURIComponent)
          if (segments.length === 0 || segments[0] === '') return undefined
          return { sessionId: undefined, path: unc ? `//${segments.join('/')}` : `/${segments.join('/')}` }
        }
        return undefined
      } catch {
        // A malformed escape decodes to nothing rather than to a wrong file.
        return undefined
      }
    }

    /** `@path` mention text the composer's reference grammar understands. */
    const mention = (path) => {
      if (/[\u0000-\u001f\u007f-\u009f"]/u.test(path)) return undefined
      return /\s/u.test(path) ? `@"${path}"` : `@${path}`
    }

    // ---- the viewer chunk ---------------------------------------------------

    /** Resolved viewer module, shared by every preview in the page. */
    let viewerModule
    /** Pending load, so concurrent previews share one download. */
    let viewerLoading

    /**
     * Load the viewer chunk and its stylesheet once, on first use.
     *
     * The renderer ships as the package-local async chunk `client.viewer.js`,
     * so `require.async` — not a browser-native dynamic import — is what
     * fetches it: the module system resolves the chunk against this module's
     * own URL and revision, loads it, and hands back its factory's exports.
     * That keeps the 2.6 MB renderer out of the boot bundle, so a page that
     * never opens an Office document never downloads it, while the load itself
     * stays inside the module system's dependency range.
     *
     * The stylesheet is not a module, so it keeps its own Host route.
     *
     * `client.viewer.js` is generated from `vendor/viewer.js` by
     * `scripts/build-viewer-chunk.mjs`, which wraps the prebuilt ESM viewer in
     * a module-loader registration; regenerate it whenever the vendor bundle
     * is replaced.
     * @returns the viewer module face.
     */
    const loadViewer = () => {
      if (viewerModule !== undefined) return Promise.resolve(viewerModule)
      if (viewerLoading !== undefined) return viewerLoading
      viewerLoading = (async () => {
        if (document.querySelector('link[data-file-preview-plus-styles]') === null) {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = new URL(`${ROUTE}/viewer.css`, new URL('.', document.baseURI)).href
          link.setAttribute('data-file-preview-plus-styles', '')
          document.head.append(link)
        }
        const module = await require.async('./client.viewer.js')
        viewerModule = module
        return module
      })().finally(() => { viewerLoading = undefined })
      return viewerLoading
    }

    // ---- the Office body ----------------------------------------------------

    /**
     * Render one Office document in the browser.
     *
     * The document owner hands complete bytes (this renderer registers with
     * `loading: 'bytes-complete'`), and the viewer parses them in the page.
     * The instance is torn down and rebuilt whenever the bytes change, which
     * is what the owner's content revision means.
     * @param props - document owner fields plus the plugin dictionary.
     * @returns a full-height viewer host, or a status line.
     */
    function OfficeBody(props) {
      const { content, resourceAddress, t, scrollportRef } = props
      const host = useRef(null)
      const [phase, setPhase] = useState({ kind: 'loading' })
      const [attempt, setAttempt] = useState(0)
      const name = useMemo(() => {
        const file = addressOf(resourceAddress)
        return file === undefined || file.path === '' ? 'document' : baseName(file.path)
      }, [resourceAddress])
      const theme = useMemo(() => {
        // 'auto' would follow the OS, not the app; read the app's own class.
        const root = document.documentElement
        if (root.classList.contains('dsw-theme-dark') || root.dataset.theme === 'dark') return 'dark'
        if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
        return 'light'
      }, [])

      useEffect(() => {
        const node = host.current
        if (node === null || content?.kind !== 'bytes') return undefined
        let disposed = false
        let viewer
        let failed = false
        const clear = () => {
          try { viewer?.destroy?.() } catch { /* Teardown must not block retries. */ }
          viewer = undefined
          node.replaceChildren()
        }
        const fail = error => {
          if (disposed) return
          failed = true
          clear()
          setPhase({ kind: 'failed', message: String(error?.message ?? error) })
        }
        setPhase({ kind: 'loading' })
        loadViewer().then((module) => {
          if (disposed) return
          try {
            viewer = module.createViewer({
              container: node,
              file: new File([content.data], name),
              fileName: name,
              width: '100%',
              height: '100%',
              fit: 'width',
              toolbar: true,
              theme,
              locale: 'zh-CN',
              plugins: [module.officePlugin()],
              onError: fail,
            })
            if (failed) clear()
            else setPhase({ kind: 'ready' })
          } catch (error) { fail(error) }
        }).catch((error) => {
          fail(error)
        })
        return () => {
          disposed = true
          clear()
        }
      }, [attempt, content, name, theme])

      useEffect(() => {
        if (typeof scrollportRef === 'function') scrollportRef(host.current)
        return () => {
          if (typeof scrollportRef === 'function') scrollportRef(null)
        }
      }, [scrollportRef, phase.kind])

      const address = resourceAddress ?? ''

      if (content?.kind !== 'bytes') {
        // The owner has not handed the bytes over yet (or the file changed).
        return h('p', { className: 'wfp-preview-status' }, t('state.noBytes'))
      }

      return h('div', { className: 'wfp-preview-root', [ADDRESS]: address || undefined },
        h('div', { ref: host, className: 'wfp-preview-host' }),
        phase.kind === 'failed' ? h('div', { className: 'wfp-preview-status wfp-preview-overlay' },
          h('p', { className: 'wfp-preview-line' }, t('state.failed')),
          h('p', { className: 'wfp-preview-detail' }, phase.message),
          h('button', { type: 'button', className: 'wfp-preview-button', onClick: () => setAttempt(value => value + 1) }, t('state.retry')))
        : phase.kind === 'loading'
          ? h('p', { className: 'wfp-preview-status wfp-preview-overlay' }, t('state.loading'))
          : null)
    }

    // ---- selection plumbing -------------------------------------------------

    /**
     * Find the page a selection sits on, when the renderer exposes it.
     * @param element - the element holding the selection.
     * @returns the 1-based page number, or `undefined`.
     */
    const pageOf = (element) => {
      let node = element
      while (node !== null && node !== undefined) {
        for (const attribute of ['data-pdf-page', 'data-page-number']) {
          const value = node.getAttribute?.(attribute)
          if (value !== null && value !== undefined && /^\d+$/u.test(String(value))) return Number(value)
        }
        node = node.parentElement
      }
      return undefined
    }

    /**
     * Resolve the file a preview surface belongs to.
     * @param surface - the preview element containing the selection.
     * @returns the Session and path, or `undefined` when the file is unknown.
     */
    const fileOf = (surface) => addressOf(surface.closest?.(ADDRESSED)?.getAttribute('data-file-preview-plus')
      ?? surface.closest?.(ADDRESSED)?.getAttribute('data-textpreview-url'))

    // ---- the prompt ---------------------------------------------------------

    /**
     * One field and one button: the comment that rides along with the quote.
     *
     * Built imperatively rather than as part of a React tree: the selection
     * menu must work above any preview renderer, including ones this plugin
     * does not own, so there is no always-mounted component to portal from.
     * @param t - bound dictionary.
     * @returns the trimmed comment, or `undefined` when cancelled.
     */
    const askComment = (t, signal) => new Promise((resolve) => {
      const overlay = document.createElement('div')
      overlay.className = 'wfp-preview-modal'
      overlay.setAttribute('data-file-preview-plus-dialog', '')

      const bar = document.createElement('div')
      bar.className = 'wfp-preview-prompt'
      bar.setAttribute('role', 'dialog')
      bar.setAttribute('aria-modal', 'true')
      bar.setAttribute('aria-label', t('dialog.title'))
      overlay.append(bar)

      const input = document.createElement('input')
      input.type = 'text'
      input.className = 'wfp-preview-comment'
      input.placeholder = t('dialog.placeholder')
      input.setAttribute('aria-label', t('dialog.placeholder'))

      const confirm = document.createElement('button')
      confirm.type = 'button'
      confirm.className = 'wfp-preview-check'
      confirm.setAttribute('aria-label', t('dialog.add'))
      confirm.title = t('dialog.add')
      confirm.append(checkGlyph())
      const cancel = document.createElement('button')
      cancel.type = 'button'
      cancel.className = 'wfp-preview-cancel'
      cancel.setAttribute('aria-label', t('dialog.cancel'))
      cancel.title = t('dialog.cancel')
      cancel.textContent = '×'
      bar.append(input, confirm, cancel)

      /** Tear the prompt down and answer once. */
      let closed = false
      const close = (answer) => {
        if (closed) return
        closed = true
        signal?.removeEventListener('abort', abort)
        document.removeEventListener('keydown', onKeyDown, true)
        overlay.remove()
        resolve(answer)
      }
      const abort = () => close(undefined)
      signal?.addEventListener('abort', abort, { once: true })
      const onKeyDown = (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close(undefined)
      }
      // Enter submits: the field holds nothing but a comment, so a newline has
      // nowhere to go and the reflex can only mean "done".
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing === true || event.keyCode === 229) return
        event.preventDefault()
        close(input.value.trim())
      })
      confirm.addEventListener('click', () => close(input.value.trim()))
      cancel.addEventListener('click', () => close(undefined))
      overlay.addEventListener('mousedown', (event) => {
        if (event.target === overlay) close(undefined)
      })
      overlay.addEventListener('click', event => { if (event.target === overlay) close(undefined) })
      document.addEventListener('keydown', onKeyDown, true)
      document.body.append(overlay)
      input.focus()
    })

    /** The confirming glyph: one stroked check on a brand-filled button. */
    const checkGlyph = () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 16 16')
      svg.setAttribute('width', '14')
      svg.setAttribute('height', '14')
      svg.setAttribute('aria-hidden', 'true')
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('d', 'M3.4 8.4 6.5 11.5 12.6 4.7')
      path.setAttribute('fill', 'none')
      path.setAttribute('stroke', 'currentColor')
      path.setAttribute('stroke-width', '1.8')
      path.setAttribute('stroke-linecap', 'round')
      path.setAttribute('stroke-linejoin', 'round')
      svg.append(path)
      return svg
    }


    // ---- editor actions: builtin readers and their declarations stay intact ---
    const BUILTIN = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/'
    const EDIT_GROUPS = [
      { reader: 'markdown', extensions: ['md', 'markdown'], loading: 'text-pages' },
      { reader: 'excel', extensions: ['csv', 'tsv'], loading: 'bytes-complete' },
      { reader: 'html', extensions: ['html', 'htm'], loading: 'bytes-complete' },
      { reader: 'code', extensions: ['json','jsonc','jsonl','yaml','yml','toml','xml','svg','css','scss','less','js','jsx','mjs','cjs','ts','tsx','py','rb','php','sh','bash','zsh','fish','ps1','bat','cmd','c','h','cc','cpp','hpp','cs','java','go','rs','swift','kt','kts','scala','sql','r','lua','pl','ex','exs','erl','hr'], loading: 'text-pages', sourceLines: true },
      { reader: 'text', extensions: ['txt','text','log','mdx','tex','latex','ini','conf','cfg','config','dockerfile','makefile','gitignore','gitattributes','editorconfig','npmrc','yarnrc','env'], loading: 'text-pages', sourceLines: true },
    ]
    // Keep exactly one raw draft per source, not one per editor/view mode.
    const drafts = new Map(), draftListeners = new Set()
    const publishDraft = () => { for (const listener of draftListeners) listener() }
    const splitFrontmatter = raw => {
      const match = /^\uFEFF?---(?:\r\n|\n)(?:[^]*?(?:\r\n|\n))?---(?:\r\n|\n|$)/u.exec(raw)
      if (match) return [match[0], raw.slice(match[0].length)]
      return raw.startsWith('\uFEFF') ? ['\uFEFF', raw.slice(1)] : ['', raw]
    }
    const useDraft = address => {
      const [, tick] = useState(0)
      useEffect(() => { const fn = () => tick(n => n + 1); draftListeners.add(fn); return () => draftListeners.delete(fn) }, [address])
      return drafts.get(address)
    }
    const editorIdentity = props => {
      const tab = props.useTabInfo().tab
      const address = props.resourceAddress || tab.contentId
      let file = addressOf(address)
      const cwd = props.useSessions?.(snapshot => snapshot.byId[props.sessionId]?.cwd)
      if (file?.path.startsWith('/') && cwd?.startsWith('/') && !file.path.includes('\\') && !cwd.includes('\\')) {
        const root = cwd.replace(/\/+$/u, '')
        const relative = file.path.startsWith(root + '/') ? file.path.slice(root.length + 1) : undefined
        file = relative && !relative.split('/').some(part => !part || part === '.' || part === '..') ? { sessionId: props.sessionId, path: relative } : undefined
      }
      return { address, tab, file: file?.sessionId && file.path && !file.path.startsWith('/') ? file : undefined }
    }
    const editRequest = async (file, body) => {
      const response = await fetch(new URL(ROUTE + '/edit?session=' + encodeURIComponent(file.sessionId) + '&path=' + encodeURIComponent(file.path), document.baseURI), body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const answer = await response.json()
      if (!response.ok) { const error = new Error(answer.error?.message || answer.message || 'Unable to edit file'); error.status = response.status; throw error }
      return answer
    }
    function EditorSurface({ address, file, t }) {
      const state = useDraft(address), host = useRef(null), previewHost = useRef(null)
      const markdown = /\.(md|markdown)$/iu.test(file.path)
      useEffect(() => {
        if (!state?.editing || !state.ready || !host.current) return
        let disposed = false, handle, preview
        const destroy = instance => { try { Promise.resolve(instance?.destroy()).catch(() => {}) } catch {} }
        const changed = value => {
          if (disposed || drafts.get(address) !== state) return
          state.draft = value; state.dirty = value !== state.original
          state.error = undefined; publishDraft()
        }
        if (!document.querySelector('link[data-file-preview-plus-editor-styles]')) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL(ROUTE + '/editor.css', document.baseURI).href; link.setAttribute('data-file-preview-plus-editor-styles', ''); document.head.append(link) }
        require.async('./client.editor.js').then(async module => {
          if (disposed) return
          handle = await module.createSourceEditor({ host: host.current, value: state.draft, path: file.path, onChange: changed })
          if (disposed) { destroy(handle); return }
          if (handle.getValue() !== state.draft) handle.setValue(state.draft)
          state.handle = handle; state.flush = () => changed(handle.getValue()); handle?.focus()
          if (markdown && previewHost.current) {
            preview = await module.createMarkdownPreview({ host: previewHost.current, value: splitFrontmatter(state.draft)[1] })
            if (disposed) destroy(preview); else preview.setValue(splitFrontmatter(state.draft)[1])
          }
        }).catch(error => { if (!disposed) { state.error = error.message; publishDraft() } })
        const sync = () => { if (!disposed) { if (handle && handle.getValue() !== state.draft) handle.setValue(state.draft); try { preview?.setValue(splitFrontmatter(state.draft)[1]) } catch (error) { state.error = error.message } } }
        draftListeners.add(sync)
        return () => { disposed = true; draftListeners.delete(sync); if (state.handle === handle) { state.handle = undefined; state.flush = undefined }; destroy(handle); destroy(preview) }
      }, [address, state?.editing, state?.ready])
      return h('div', { className: 'wfp-edit-area', 'data-file-preview-plus-editor': true },
        state?.error ? h('div', { role: 'alert', className: 'wfp-preview-detail' }, state.error) : null,
        !state?.ready && !state?.error ? h('div', { role: 'status' }, t('edit.loading')) : null,
        h('div', { className: markdown ? 'wfp-edit-split' : 'wfp-edit-single' },
          h('section', { className: 'wfp-edit-pane', 'aria-label': t('edit.source') }, markdown ? h('div', { className: 'wfp-edit-pane-label' }, t('edit.source')) : null, h('div', { className: 'wfp-editor-host', ref: host })),
          markdown ? h('section', { className: 'wfp-edit-pane wfp-edit-preview-pane', 'aria-label': t('edit.preview') }, h('div', { className: 'wfp-edit-pane-label' }, t('edit.preview')), h('div', { className: 'wfp-markdown-preview-host', ref: previewHost })) : null))
    }
    const editIcon = name => h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false }, h('path', { d: name === 'save' ? 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2ZM7 3v6h10V3M7 21v-8h10v8' : name === 'cancel' ? 'm6 6 12 12M6 18 18 6' : 'm16 3 5 5M4 20l4-1L21 6a2.1 2.1 0 0 0-3-3L5 16l-1 4Z' }))
    function EditAction(props) {
      const { address, file } = editorIdentity(props), state = useDraft(address), t = props.t
      const dialog = useRef(null), trigger = useRef(null), continueButton = useRef(null), cancelButton = useRef(null), confirmBox = useRef(null)
      useEffect(() => {
        if (!state?.editing || !dialog.current) return
        const node = dialog.current, previous = document.activeElement
        node.showModal?.()
        return () => { node.close?.(); (trigger.current || previous)?.focus?.() }
      }, [state?.editing])
      useEffect(() => {
        if (!state?.editing) return
        if (state.confirmDiscard) continueButton.current?.focus()
        else cancelButton.current?.focus()
      }, [state?.confirmDiscard])
      useEffect(() => () => {
        const current = drafts.get(address)
        if (current && !current.ready && drafts.get(address) === current) { current.editing = false; drafts.delete(address); publishDraft() }
      }, [address])
      useEffect(() => {
        const onUnload = event => { if (state?.editing && state.dirty) { event.preventDefault(); event.returnValue = '' } }
        window.addEventListener?.('beforeunload', onUnload)
        return () => window.removeEventListener?.('beforeunload', onUnload)
      }, [state?.editing, state?.dirty])
      if (!file || !EDIT_GROUPS.some(group => group.extensions.includes(file.path.split('.').at(-1).toLowerCase()))) return null
      const enter = async () => {
        let next = drafts.get(address)
        if (next?.editing) return
        next = { editing: true, ready: false, dirty: false, confirmDiscard: false }
        drafts.set(address, next); publishDraft()
        try { const answer = await editRequest(file); if (drafts.get(address) !== next || !next.editing) return; Object.assign(next, { ready: true, writable: answer.writable, original: answer.content, draft: answer.content, revision: answer.revision, error: answer.writable ? undefined : t('edit.readonly') }); publishDraft() }
        catch (error) { if (drafts.get(address) === next && next.editing) { next.error = error.message; publishDraft() } }
      }
      const discard = () => { if (state.saving) return; state.editing = false; state.confirmDiscard = false; state.error = undefined; drafts.delete(address); publishDraft() }
      const dismissConfirmation = () => { state.confirmDiscard = false; publishDraft() }
      const cancel = () => { state.flush?.(); if (state.saving) return; if (state.confirmDiscard) { dismissConfirmation(); return }; if (state.dirty) { state.confirmDiscard = true; publishDraft() } else discard() }
      const save = async () => {
        if (state.saving || !state.ready || !state.writable || state.confirmDiscard) return
        state.flush?.()
        if (!state.dirty) return
        const submitted = state.draft
        state.saving = true; state.error = undefined; publishDraft()
        try { const answer = await editRequest(file, { content: submitted, revision: state.revision }); state.original = submitted; state.saved = submitted; state.revision = answer.revision; state.dirty = state.draft !== submitted; state.editing = state.dirty }
        catch (error) { state.error = error.status === 409 ? t('edit.conflict') : error.message }
        finally { state.saving = false; publishDraft() }
      }
      const iconButton = (label, icon, onClick, disabled = false, ref) => h('button', { ref, type: 'button', className: 'wfp-edit-tool wfp-edit-launch', title: label, 'aria-label': label, onClick, disabled }, editIcon(icon))
      if (!state?.editing) return h('div', { className: 'wfp-edit-tools' }, iconButton(t('edit.start'), 'edit', () => { void enter() }, false, trigger))
      const tools = h('div', { className: 'wfp-edit-tools', role: 'group', 'aria-label': t('edit.start') },
        iconButton(t(state.saving ? 'edit.saving' : state.dirty ? 'edit.saveDirty' : 'edit.save'), 'save', () => { void save() }, state.saving || !state.ready || !state.writable || !state.dirty),
        iconButton(t('dialog.cancel'), 'cancel', cancel, state.saving, cancelButton))
      const titleId = 'wfp-edit-title-' + encodeURIComponent(address), confirmId = titleId + '-confirm'
      const confirmation = state.confirmDiscard ? h('div', { className: 'wfp-edit-confirm-overlay' }, h('div', { ref: confirmBox, className: 'wfp-edit-confirm', role: 'alertdialog', 'aria-modal': true, 'aria-labelledby': confirmId },
        h('h3', { id: confirmId }, t('edit.discard')),
        h('p', null, t('edit.discardDetail')),
        h('div', { className: 'wfp-edit-confirm-actions' }, h('button', { ref: continueButton, type: 'button', className: 'wfp-edit-confirm-continue', onClick: dismissConfirmation }, t('edit.continue')), h('button', { type: 'button', className: 'wfp-edit-confirm-discard', onClick: discard }, t('edit.discardAction'))))) : null
      return h('dialog', { ref: dialog, className: 'wfp-edit-dialog', 'aria-labelledby': titleId, onCancel: event => { event.preventDefault(); cancel() }, onKeyDown: event => {
        if (state.confirmDiscard && event.key === 'Escape') { event.preventDefault(); event.stopPropagation?.(); dismissConfirmation(); return }
        if (event.key !== 'Tab') return
        const root = state.confirmDiscard ? confirmBox.current : dialog.current
        const nodes = [...(root?.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]') || [])].filter(node => node.getClientRects().length > 0)
        const first = nodes[0], last = nodes.at(-1)
        if (!first) { event.preventDefault(); return }
        if (event.shiftKey && (document.activeElement === first || !nodes.includes(document.activeElement))) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && (document.activeElement === last || !nodes.includes(document.activeElement))) { event.preventDefault(); first?.focus() }
      } }, h('div', { className: 'wfp-edit-dialog-content', inert: state.confirmDiscard ? true : undefined, 'aria-hidden': state.confirmDiscard ? true : undefined },
        h('header', { className: 'wfp-edit-header' }, h('div', { className: 'wfp-edit-heading' }, h('h2', { id: titleId }, file.path.split('/').at(-1)), h('div', { className: 'wfp-edit-path', title: file.path }, file.path)), tools),
        h(EditorSurface, { key: address, address, file, t })), confirmation)
    }
    function registerEditors(ctx) {
      for (const group of EDIT_GROUPS) {
        ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document.action', () => ctx.slots.register({ name: 'sidebar.right.tab.document.action', key: BUILTIN + group.reader, locale: NS }, EditAction)))
      }
    }

    // ---- the plugin ---------------------------------------------------------

    /**
     * Register the renderer, its body, the selection menu, and the stylesheet.
     * @param ctx - the Client root context.
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      registerEditors(ctx)
      ctx.effect(() => { const onUnload = event => { if ([...drafts.values()].some(state => state.dirty)) { event.preventDefault(); event.returnValue = '' } }; window.addEventListener?.('beforeunload', onUnload); return () => window.removeEventListener?.('beforeunload', onUnload) }, 'file-preview-plus: draft protection')

      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'file-preview-plus: dictionaries')
      ctx.effect(() => installStyles(), 'file-preview-plus: stylesheet')

      // ---- the browser Office renderer ------------------------------------

      ctx.effect(() => ctx.documentPreviews.register({
        id: BODY_ID,
        extensions: OFFICE,
        binaryExtensions: OFFICE,
        // The extension band outranks a built-in definition, which is how the
        // Host conversion path is replaced rather than merely extended.
        priority: 'extension',
        title: () => t('preview.title'),
        loading: 'bytes-complete',
        wrap: false,
      }), 'file-preview-plus: office definition')

      ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
        name: 'sidebar.right.tab.document',
        key: BODY_ID,
        locale: NS,
      }, OfficeBody)), 'file-preview-plus: office body')

      // ---- the selection menu ---------------------------------------------

      /**
       * Compose one selection into the Session composer.
       * @param seed - file, location, content, and comment.
       * @returns whether the composer accepted anything.
       */
      const addToChat = async (seed) => {
        const actx = ctx.sessions?.scope?.(seed.sessionId)
        const input = actx === undefined ? undefined : actx.get('conversation')?.input.for(actx)
        const token = typeof seed.path === 'string' && seed.path !== '' ? mention(seed.path) : undefined
        /** The clipboard form of the same payload, used when the composer refuses it. */
        const asText = () => [
          token ?? seed.path,
          seed.content === '' ? '' : `> ${seed.content}`,
          seed.comment === '' ? '' : `${t('dialog.comment')}：${seed.comment}`,
        ].filter(Boolean).join('\n\n')
        if (input === undefined) {
          await copyToClipboard(asText())
          ctx.contextMenus.notify(t('notice.noComposer'), false)
          return
        }
        // Insertions are anchored by the live caret, never by draft.length: a
        // chip occupies one unit in the editor's detect text but its whole
        // clipboard text in the draft, so the two lengths drift apart as soon
        // as one chip is present.
        const caret = () => {
          const captured = input.captureInsertion?.() ?? input.actions?.captureInsertion?.()
          if (captured !== undefined && typeof captured.start === 'number' && typeof captured.draftRev === 'number') return captured
          const state = input.state.getSnapshot()
          return { start: state.draft.length, end: state.draft.length, draftRev: state.draftRev }
        }
        /** Append one line group at the live caret, verbatim. */
        const append = text => {
          if (!input.insertText(text, caret())) throw new Error('the composer refused the text')
        }
        try {
          if (token !== undefined) {
            // The separator is its own insertion: a chip's reference id must
            // stay exactly the mention, or its owner cannot resolve it later.
            const before = input.state.getSnapshot()
            if (before.draft !== '' && !/\s$/u.test(before.draft) && !input.insertText(' ', caret())) {
              throw new Error('the composer refused the separator')
            }
            const span = caret()
            const inserted = input.insertReference({
              source: 'reference',
              ref: token,
              label: baseName(seed.path),
              appearance: 'file',
              clipboardText: token,
            }, span)
            if (!inserted) throw new Error('the composer refused the reference')
          }
          // The quote sits on its own line, as the chip does, so the three
          // blocks read top to bottom and can be selected and deleted together.
          if (seed.content !== '') {
            if (!input.insertText('\n\n', caret())) throw new Error('the composer refused the line break')
            if (!input.insertQuote(seed.content)) throw new Error('the composer refused the quote')
          }
          const lines = []
          if (seed.location !== undefined && seed.location !== '') lines.push(`（${t('dialog.file')}：${seed.path} · ${t('dialog.location')}：${seed.location}）`)
          if (seed.comment !== '') lines.push(`${t('dialog.comment')}：${seed.comment}`)
          if (lines.length > 0) append(`\n\n${lines.join('\n')}`)
          input.focus()
          ctx.contextMenus.notify(t('notice.added'), true)
        } catch {
          await copyToClipboard(asText())
          ctx.contextMenus.notify(t('notice.failed'), false)
        }
      }
      /** Copy text, reporting rather than throwing when the browser refuses. */
      const copyToClipboard = async (text) => {
        try {
          await navigator.clipboard.writeText(text)
          return true
        } catch {
          return false
        }
      }

      ctx.effect(() => ctx.contextMenus.register({
        id: 'file-preview-selection',
        target: MENU_TARGET,
        order: 10,
        resolve: value => [
          {
            id: 'copy',
            label: t('menu.copy'),
            run: async () => {
              const copied = await copyToClipboard(value.text)
              ctx.contextMenus.notify(copied ? t('notice.copied') : t('notice.failed'), copied)
            },
          },
          {
            id: 'add-to-chat',
            label: t('menu.addToChat'),
            run: async () => {
              // The quote is always the selection; only the comment is asked for.
              const comment = await askComment(t)
              if (comment === undefined) return
              await addToChat({ ...value, content: value.text, comment })
            },
          },
        ],
      }), 'file-preview-plus: selection menu')

      let touchMode = () => false
      // Touch selection is observed, never claimed: the browser's copy menu stays native.
      ctx.effect(() => {
        let touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
        let button, snapshot, prompt, prompting = false
        const elementOf = node => node?.nodeType === 1 ? node : node?.parentElement
        const editable = element => element?.closest?.('input, textarea, [contenteditable], [data-file-preview-plus-dialog]')
        const hide = () => { button?.remove(); button = undefined; snapshot = undefined }
        const valid = seed => seed && seed.surface.isConnected !== false && fileOf(seed.surface)?.path === seed.path && fileOf(seed.surface)?.sessionId === seed.sessionId
        const position = () => {
          if (!button || !snapshot) return
          const rect = snapshot.surface.getBoundingClientRect?.()
          if (!rect) return
          const height = window.innerHeight || document.documentElement.clientHeight || 800
          const width = window.innerWidth || document.documentElement.clientWidth || 600
          if (rect.bottom <= 0 || rect.top >= height || rect.right <= 0 || rect.left >= width) { hide(); return }
          button.style.left = Math.max(12, Math.min(width - (button.offsetWidth || 130) - 12, rect.right - (button.offsetWidth || 130) - 12)) + 'px'
          button.style.top = Math.max(12, Math.min(height - 56, rect.bottom - 56)) + 'px'
        }
        const onSelection = () => {
          if (!touch || prompting) { hide(); return }
          const selected = window.getSelection?.()
          const element = elementOf(selected?.anchorNode)
          const end = elementOf(selected?.focusNode || selected?.anchorNode)
          const surface = element?.closest?.(SURFACE)
          const text = selected && !selected.isCollapsed && selected.rangeCount ? String(selected).trim() : ''
          const file = surface && fileOf(surface)
          if (!text || !surface || !file || editable(element) || editable(end) || end?.closest?.(SURFACE) !== surface) { hide(); return }
          const page = pageOf(element)
          snapshot = { text, ...file, surface, location: page === undefined ? undefined : t('dialog.page', { n: page }) }
          if (!button) {
            button = document.createElement('button')
            button.type = 'button'; button.className = 'wfp-preview-touch'; button.textContent = t('menu.addToChat')
            button.addEventListener('pointerdown', event => event.preventDefault())
            button.addEventListener('mousedown', event => event.preventDefault())
            button.addEventListener('click', async () => {
              const seed = snapshot
              if (!valid(seed) || prompting) { hide(); return }
              hide(); prompting = true; prompt = new AbortController()
              activeSeed = seed
              try {
                const comment = await askComment(t, prompt.signal)
                if (comment !== undefined && valid(seed) && !prompt.signal.aborted) await addToChat({ ...seed, content: seed.text, comment })
              } finally { prompting = false; prompt = undefined; activeSeed = undefined }
            })
            document.body.append(button)
          }
          position()
        }
        let activeSeed
        const checkSource = () => {
          if (snapshot && !valid(snapshot)) hide()
          if (activeSeed && !valid(activeSeed)) prompt?.abort()
        }
        const onPointer = event => {
          if (event.pointerType) touch = event.pointerType !== 'mouse'
          if (!touch) hide()
        }
        const onTouch = () => { touch = true }
        const onCancel = () => { hide(); prompt?.abort() }
        const onScroll = () => { checkSource(); position() }
        const observer = typeof MutationObserver === 'function' ? new MutationObserver(checkSource) : undefined
        observer?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-file-preview-plus', 'data-textpreview-url'] })
        document.addEventListener('selectionchange', onSelection)
        document.addEventListener('pointerdown', onPointer, true)
        document.addEventListener('touchstart', onTouch, true)
        document.addEventListener('pointercancel', onCancel, true)
        document.addEventListener('touchcancel', onCancel, true)
        document.addEventListener('scroll', onScroll, true)
        window.addEventListener?.('resize', onScroll)
        // Shared with the context-menu listener so touch never steals Copy.
        touchMode = () => touch
        return () => {
          hide(); prompt?.abort(); observer?.disconnect(); touchMode = () => false
          document.removeEventListener('selectionchange', onSelection)
          document.removeEventListener('pointerdown', onPointer, true)
          document.removeEventListener('touchstart', onTouch, true)
          document.removeEventListener('pointercancel', onCancel, true)
          document.removeEventListener('touchcancel', onCancel, true)
          document.removeEventListener('scroll', onScroll, true)
          window.removeEventListener?.('resize', onScroll)
        }
      }, 'file-preview-plus: touch selection')

      // The preview surface has no selection event, so the menu hooks the one
      // browser event that carries a text selection: a right-click. It only
      // claims the event inside a preview and only with a live selection, so
      // every other context menu in the app keeps working.
      ctx.effect(() => {
        const onContextMenu = (event) => {
          if (touchMode() || event.pointerType === 'touch' || event.pointerType === 'pen') return
          const selection = window.getSelection?.()
          if (selection === null || selection === undefined) return
          if (selection.rangeCount === 0 || selection.isCollapsed) return
          const text = String(selection).trim()
          if (text === '') return
          const anchor = selection.anchorNode
          const element = anchor?.nodeType === 1 ? anchor : anchor?.parentElement
          if (element === null || element === undefined) return
          if (element.closest?.('input, textarea, [contenteditable], [data-file-preview-plus-editor]')) return
          const surface = element.closest?.(SURFACE)
          if (surface === null || surface === undefined) return
          const file = fileOf(surface)
          const page = pageOf(element)
          event.preventDefault()
          event.stopPropagation()
          ctx.contextMenus.open({
            kind: MENU_TARGET,
            value: {
              text,
              sessionId: file?.sessionId,
              path: file?.path,
              location: page === undefined ? undefined : t('dialog.page', { n: page }),
            },
          }, { x: event.clientX, y: event.clientY })
        }
        document.addEventListener('contextmenu', onContextMenu, true)
        return () => document.removeEventListener('contextmenu', onContextMenu, true)
      }, 'file-preview-plus: selection menu listener')
    }

    /** The plugin's own stylesheet, inserted once per page. */
    const installStyles = () => {
      const css = `
.wfp-edit-dialog{position:fixed;inset:0;width:min(1280px,96vw);height:90dvh;max-width:96vw;max-height:96dvh;margin:auto;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary);box-sizing:border-box;overflow:hidden;box-shadow:0 16px 64px #0004}.wfp-edit-dialog[open]{display:flex;flex-direction:column}.wfp-edit-dialog::backdrop{background:#0007}.wfp-edit-dialog-content{display:flex;flex-direction:column;min-height:0;height:100%;flex:1}.wfp-edit-header{display:flex;align-items:center;gap:16px;padding:12px 16px;border-bottom:1px solid var(--dsw-alias-border-l2);flex:none}.wfp-edit-heading{flex:1;min-width:0}.wfp-edit-heading h2{margin:0;font-size:14px;line-height:22px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wfp-edit-path{font-size:11px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wfp-edit-header .wfp-edit-tools{gap:6px;order:1;margin-left:auto;align-self:flex-start}.wfp-edit-split,.wfp-edit-single{display:flex;min-height:0;min-width:0;flex:1;overflow:hidden}.wfp-edit-pane{display:flex;flex-direction:column;min-width:0;min-height:0;flex:1;overflow:hidden}.wfp-edit-preview-pane{border-left:1px solid var(--dsw-alias-border-l2)}.wfp-edit-pane-label{padding:8px 12px;font-size:11px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l2);flex:none}.wfp-markdown-preview-host{flex:1;min-height:0;overflow:auto}.wfp-edit-confirm-overlay{position:absolute;inset:0;display:grid;place-items:center;padding:20px;background:#0005;z-index:2}.wfp-edit-confirm{width:min(360px,100%);box-sizing:border-box;padding:22px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 48px #0005}.wfp-edit-confirm h3{font-size:15px;margin:0 0 10px}.wfp-edit-confirm p{font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin:0 0 20px}.wfp-edit-confirm-actions{display:flex;justify-content:flex-end;gap:8px}.wfp-edit-confirm-actions button{font:inherit;font-size:13px;min-height:36px;padding:6px 12px;cursor:pointer;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base)}.wfp-edit-confirm-continue{font-weight:600}.wfp-edit-confirm-actions button:hover{background:var(--dsw-alias-interactive-bg-hover)}.wfp-edit-confirm-actions button:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}@media(max-width:640px){.wfp-edit-header{padding:10px;gap:8px}.wfp-edit-split{flex-direction:column}.wfp-edit-preview-pane{border-left:0;border-top:1px solid var(--dsw-alias-border-l2)}.wfp-markdown-preview-host{min-width:0}.wfp-edit-confirm-actions button{min-height:44px}}.wfp-edit-tool{min-width:44px;min-height:44px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}.wfp-edit-launch{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;min-width:28px;min-height:28px;padding:6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;box-shadow:none;color:var(--dsw-alias-label-secondary);line-height:1}.wfp-edit-launch svg{width:15px;height:15px;flex:none}@media(hover:hover){.wfp-edit-launch:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}}
/* The installed PreviewFrame header is a flex row; slot outlets use display:contents. */
:has(>[data-textpreview-path]):has(.wfp-edit-launch)>[data-textpreview-path]{order:-2}
:has(>[data-textpreview-path]) .wfp-edit-tools:has(>.wfp-edit-launch):not(.wfp-edit-dialog *){order:-1}.wfp-edit-launch:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}.wfp-edit-tool:disabled{opacity:.4;cursor:default}.wfp-edit-tools{display:flex;align-items:center;flex:none}.wfp-edit-area{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;height:100%;overflow:hidden}.wfp-editor-host{flex:1;min-height:0;overflow:auto}.wfp-edit-hint{padding:4px 8px;color:var(--dsw-alias-label-secondary);font-size:12px}.wfp-preview-root { position: relative; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; height: 100%; }
.wfp-preview-host { position: absolute; inset: 0; display: flex; min-height: 0; min-width: 0; }
.wfp-preview-host > * { flex: 1 1 auto; min-width: 0; min-height: 0; }
.wfp-preview-status { padding: 16px; color: var(--dsw-alias-label-secondary); font-size: var(--dsh-content-font-size-secondary); }
.wfp-preview-overlay.wfp-preview-status { position: absolute; inset: auto 0 0 0; text-align: center; }
.wfp-preview-line { margin: 0 0 8px; color: var(--dsw-alias-label-primary); }
.wfp-preview-detail { margin: 0 0 12px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.wfp-preview-button { font: inherit; padding: 5px 12px; border-radius: var(--dsw-radius-sm); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); cursor: pointer; }
.wfp-preview-button:hover { background: var(--dsw-alias-interactive-bg-hover); }
.wfp-preview-button:focus-visible { outline: 2px solid var(--dsw-alias-border-selected); outline-offset: 1px; }
.wfp-preview-prompt { display: flex; align-items: center; gap: 8px; width: min(420px, 100%); padding: 8px 8px 8px 14px; border-radius: var(--dsw-radius-lg); border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); box-shadow: 0 16px 40px color-mix(in srgb, #000 22%, transparent); }
.wfp-preview-comment { flex: 1; min-width: 0; font: inherit; font-size: var(--dsh-content-font-size-secondary); padding: 4px 0; border: 0; background: none; color: var(--dsw-alias-label-primary); outline: none; }
.wfp-preview-comment::placeholder { color: var(--dsw-alias-label-tertiary); }
.wfp-preview-check { position:relative; flex: none; width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-on-color); cursor: pointer; }
.wfp-preview-check { width:44px;height:44px;background:none;isolation:isolate; }
.wfp-preview-check::before { content:'';position:absolute;width:28px;height:28px;left:8px;top:8px;z-index:-1;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-brand-primary); }
.wfp-preview-cancel { position:relative;flex:none;width:44px;height:44px;border:0;padding:0;background:none;color:var(--dsw-alias-label-secondary);font-size:20px;cursor:pointer; }
.wfp-preview-prompt { gap:4px;padding:4px 8px; }
.wfp-preview-touch { position:fixed;z-index:59;min-height:44px;max-width:calc(100vw - 24px);padding:8px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer; }
.wfp-preview-check:hover { opacity: .9; }
.wfp-preview-check:focus-visible { outline: 2px solid var(--dsw-alias-border-selected); outline-offset: 2px; }
.wfp-preview-modal { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 24px; }
`
      const tag = document.createElement('style')
      tag.setAttribute('data-plugin', '@local/file-preview-plus')
      tag.textContent = css
      document.head.append(tag)
      return () => tag.remove()
    }

    return {
      inject: ['slots', 'locale', 'contextMenus', 'sessions', 'documentPreviews'],
      apply,
    }
  },
})
