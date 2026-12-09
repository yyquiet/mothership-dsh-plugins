![The enhanced files page in the right Sidebar: chosen folders being dragged onto another folder, with the entry menu open](preview.svg)

## What the page does

- **Right-click the empty space**: upload files, upload a folder, new file, new folder, refresh.
- **Expanding**: a folder opens in place — a click selects, a double-click expands or collapses, and the chevron does the same — instead of navigating into another view. Several levels can be open on one screen, which is also what makes dragging across folders practical.
- **Selecting**: click a row; Shift-click for a range; Cmd/Ctrl-click to add or drop one; Cmd/Ctrl+A for everything, including the contents of expanded folders.
- **Right-click a file**: reference in chat, download, rename, delete.
- **Right-click a folder**: reference in chat, download, rename, delete, new file, new folder, upload files, upload folder.
- **Right-click a multi-selection**: reference in chat, download (as one zip), delete.
- **Dragging**: drop rows on a folder, a breadcrumb, or the page's empty space to move them; drop files from your desktop on the page to upload them into the open folder (or onto a folder row to upload there). Hovering over a folder for about 0.7 s while dragging opens it, so deep targets are reachable. A desktop drag no longer leaves the chat area's "drop files or images here" overlay stuck on screen: this page claims the drag first and reports it as finished after the drop, so the overlay clears without a reload.
- **Keyboard**: arrows walk the list, Right expands, Left collapses (or steps to the parent when already collapsed), Home / End jump to the ends, Space toggles one row, Backspace / Alt+Up collapses the current folder or goes up a level, Delete removes, F2 renames, Enter expands, collapses, or opens, Escape clears the selection.
- **Information**: each row shows its size and modification time, and a hover tooltip has the full detail; folders sort naturally and come before files.
- **Reference in chat**: inserts real reference chips without disturbing text already in the composer.

## Touch interaction

Normal browsing keeps the compact list: no persistent checkboxes or row action buttons. Tap a folder row to expand/collapse and a file to preview. Chevron artwork remains small with a larger touch target. Desktop mouse behavior is unchanged.

Long-press for about half a second to enter selection mode and select that item; moving or cancelling the touch cancels the gesture. The toolbar temporarily becomes Cancel / selection count / Select all, row checkboxes appear, and a bottom bar offers Reference / Download / Move / Rename / Delete. Tap rows to toggle selection; folder expansion is frozen in this mode. Select all covers visible entries only. Rename requires exactly one selection; deletion asks for confirmation. Exiting restores the normal interface.

Rename uses a temporary dialog and preserves input on failure. Move opens a panel-local destination window: tap folders to enter, go Back to the parent (Back at root closes), create a folder if needed, then confirm the current destination. Same-parent selections start in their parent, mixed-parent selections at root. Source folders and descendants cannot be destinations. Cancelling retains selection; success exits selection mode, while partial moves keep failed items selected.

## Its relationship to the built-in workspace files page

The bundle's own `cordis.patch.yml` carries a `- id: ui-sidebar-files` / `disabled: true` row that stops the built-in page, so the right Sidebar offers only the page described here, and the shortcut and guide card point at it. The two can run side by side — both the tab kind and the id differ — by deleting that row.

**Switching this bundle in Plugins works automatically in both directions:**

- Bundle on: both rows in that layer apply, the built-in page disappears, and only the page described here remains.
- Bundle off: the whole patch layer is withdrawn, the `ui-sidebar-files` row goes with it, and the built-in page returns on its own — the Sidebar shortcut and guide card go back to it too.

That row is not a patch pinned into your profile: it belongs to this bundle's layer, which is why `list_bundles` reports it under `@local/workspace-files-plus` as `overrides: ["ui-sidebar-files"]`, and why switching the bundle switches the row with it.

The one exception is **stopping only the plugin row without switching the bundle off** — the loader entry `include:workspace-files-plus`, the granularity `set_plugin` uses. The patch layer stays, `ui-sidebar-files` stays disabled, and the built-in page does not return. Everyday use of the Plugins page never hits this case.

To stop hiding the built-in page for good: delete the row in the bundle, or add `- id: ui-sidebar-files` / `  disabled: false` at the end of `~/.dsh/profiles/<name>/cordis.patch.yml` (your own layer, applied last and re-read live, so saving takes effect at once).

While the built-in plugin is stopped, the small navigator beside a document preview — which that plugin registers — disappears too; the preview itself is unaffected, and the navigator comes back with the built-in page.

## Limits

Symbolic links are left out of moves and downloads; one upload defaults to 512 MiB (configurable through the bundle); a read-only Session refuses every change; a listing caps at 5000 entries per expanded folder and says so in the footer.
