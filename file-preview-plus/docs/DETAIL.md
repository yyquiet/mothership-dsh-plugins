![Previewing a Word document in the right sidebar: select text, right-click, then copy or add it to the conversation](preview.svg)

## What this page does

- **It takes over Office files**: `doc` `docx` `docm` `dot` `dotx` `dotm` `rtf` `odt` `fodt` `wps` `ppt` `pptx` `pptm` `pps` `ppsx` `ppsm` `potx` `potm` `odp` `fodp` no longer go through the built-in renderer. The browser parses the file itself, so it does not matter whether the Host has LibreOffice or any fonts installed.
- **It renders in the right sidebar**: the document fills the width and reflows when the window resizes; the toolbar keeps zoom, rotate, paging, and fullscreen.
- **Select text and right-click**: with a selection in a preview, the menu offers **Copy** and **Add to conversation**. Copy is an ordinary copy; only a selection that falls inside a preview area is claimed, so editor and composer context menus are untouched.
- **Touch selection action**: selecting preview text with touch temporarily shows an Add to conversation button. It disappears without a selection, adds no permanent toolbar, and leaves the native copy menu alone. Activation uses captured text, file and page metadata so focusing the comment does not lose the quote. Desktop keeps its existing context menu.
- **Add to conversation**: a compact bar opens with the grey `Add an optional comment…` field, the existing check mark and a lightweight cancel control. Touch targets are at least 44px. Enter or the check submits; Cancel, Escape or a click outside dismisses it, and an empty comment is fine. Submitting lays down three blocks that read as one unit, so you can select anywhere in them and delete the lot:

  ```
  @AOS周报1120.docx          ← the reference chip (one node)
                            ← blank line
  > “会话区&工作区”已知BUG    ← the quote (one node)
                            ← blank line
  评论：这是评论              ← the comment line
  ```

  The quoted text is always your selection; nothing in a popup edits it, because editing means selecting again. A PDF quote also carries a `(file: … · position: page 7)` line above the comment, so the model knows where the passage came from.
- **Failures are retryable**: the area states why rendering failed and offers a retry; an oversized or unreadable file never breaks the sidebar.

## Online editing

- Files keep their original reading mode. Supported workspace text files offer Edit at the top right and open a temporary editing dialog. CodeMirror/the Markdown parser load only when editing is opened. The Host's file observation updates the reader after save; if it has not updated yet, use the preview's existing Reload button.
- Plain text, code, HTML, LaTeX, CSV and TSV use CodeMirror 6 source editing. CSV/TSV stay text rather than spreadsheet editors; HTML is not executed in the editor.
- `.md` and `.markdown` use a split dialog: CodeMirror source editing on the left and a read-only live preview on the right. Source preserves YAML frontmatter; preview displays the body only. `.mdx` is source-only.
- Save and Cancel are icons at the top right. Save explicitly writes the original file. Cancel or Escape opens a centered custom confirmation when modified, offering Continue editing or Discard changes. External changes cause a conflict rather than silently overwriting the file; the local draft is retained.
- Unsaved drafts stay in memory when switching tabs within this page. Refresh/leaving prompts for confirmation, but drafts are not persisted to disk and cannot be recovered after plugin reloads or abnormal page closure. Save important work promptly.
- Editing is limited to existing UTF-8 regular files inside the session workspace, at most 2 MiB. Binary files, symbolic links and outside-workspace paths are excluded; read-only sessions cannot save. Office, PDF, images and spreadsheet files remain read-only previews.

## Its relationship to the built-in preview

Office uses this plugin's browser renderer. Editable text types reuse the built-in readers in reading mode and load their editors only when needed. Images, PDFs and spreadsheet files keep the built-in previews and are not editable. Disabling this plugin restores built-in behavior.

## Limits

- Legacy formats (`doc`, `ppt`) are best effort: simple structures render as pages, complex ones only yield an explanation and text fragments. The two optional decoders for TIFF images and EMF metafiles inside a presentation are not bundled, so those are skipped while the rest of the slide still renders.
- Encrypted documents, and documents that depend on macros, are not guaranteed to render.
- The 2.6 MB renderer loads **on demand** as the package-local async chunk `client.viewer.js`, fetched by `require.async` the first time an Office file is opened; a page that never opens one never downloads it, and its bytes are served by the module loader. The Host route serves stylesheets and authenticated text-editing requests. The chunk itself is self-contained: it imports nothing, touches no CommonJS `require`, and only registers a factory that hands back `createViewer` and `officePlugin`.
- A selection is meaningful inside one preview area only; dragging across files is not treated as one quote.
