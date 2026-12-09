import { basicSetup } from 'codemirror'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { sql } from '@codemirror/lang-sql'
import { xml } from '@codemirror/lang-xml'
import { yaml } from '@codemirror/lang-yaml'
import { java } from '@codemirror/lang-java'
import { cpp } from '@codemirror/lang-cpp'
import { rust } from '@codemirror/lang-rust'
import { go } from '@codemirror/lang-go'
import { StreamLanguage } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'

const languageFor = path => {
  const ext = String(path || '').split('.').pop().toLowerCase()
  if (['js','jsx','mjs','cjs','ts','tsx'].includes(ext)) return javascript({ jsx: ['jsx','tsx'].includes(ext), typescript: ['ts','tsx'].includes(ext) })
  if (['json','jsonc'].includes(ext)) return json()
  if (['html','htm','vue','svelte'].includes(ext)) return html()
  if (['css','scss','less'].includes(ext)) return css()
  if (['md','markdown','mdown'].includes(ext)) return markdown()
  if (['py','pyw'].includes(ext)) return python()
  if (['sql'].includes(ext)) return sql()
  if (['xml','svg','xsl','xsd'].includes(ext)) return xml()
  if (['yaml','yml'].includes(ext)) return yaml()
  if (ext === 'java') return java()
  if (['c','h','cc','cpp','hpp','cxx'].includes(ext)) return cpp()
  if (ext === 'rs') return rust()
  if (ext === 'go') return go()
  if (['tex','latex','sty','cls'].includes(ext)) return StreamLanguage.define(stex)
  return []
}

/** No editor, DOM resource or network request is created until this is called. */
export function createSourceEditor({ host, value = '', path = '', onChange }) {
  let muted = false, destroyed = false, current = String(value)
  // CodeMirror's Text stores logical lines. Keep untouched bytes verbatim and
  // use the original newline convention when a real transaction changes them.
  let newline = current.includes('\r\n') ? '\r\n' : current.includes('\r') ? '\r' : '\n'
  const language = new Compartment()
  const view = new EditorView({ parent: host, state: EditorState.create({ doc: String(value), extensions: [
    basicSetup, language.of(languageFor(path)), EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': String(path || 'Source editor'), spellcheck: 'false' }),
    EditorView.updateListener.of(update => { if (update.docChanged && !muted && !destroyed) { current = update.state.doc.sliceString(0, update.state.doc.length, newline); onChange?.(current) } }),
    EditorView.theme({ '&': { height: '100%', backgroundColor: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)' }, '.cm-scroller': { overflow: 'auto', fontFamily: 'monospace' }, '.cm-content': { minHeight: '100%' }, '.cm-gutters': { backgroundColor: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-tertiary)', borderColor: 'var(--dsw-alias-border-l2)' }, '.cm-cursor': { borderLeftColor: 'var(--dsw-alias-label-primary)' } }),
  ] }) })
  return {
    getValue: () => current,
    setValue(next) { if (destroyed) return; const text = String(next ?? ''); if (text === current) return; muted = true; try { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }); current = text; newline = text.includes('\r\n') ? '\r\n' : text.includes('\r') ? '\r' : '\n' } finally { muted = false } },
    focus() { if (!destroyed) view.focus() },
    destroy() { if (!destroyed) { destroyed = true; view.destroy() } },
  }
}
