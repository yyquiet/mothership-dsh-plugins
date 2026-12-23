// DSH wraps the conversation tabs according to the middle column's width.
// Observe its border box so the dock follows the actual line count, including
// changes from resizing, translated labels and other toolbar contributions.
export function alignDockHeader(tools) {
  const header = tools?.closest('[data-slot="conversation.header"] header')
  const root = header?.closest('[data-slot="root"]')
  if (!root || !header.closest('[data-slot="main.conversation"] > [data-phase="active"]')) return

  const property = '--orb-conversation-header-height'
  function align() {
    const height = header.getBoundingClientRect().height
    if (height > 0) root.style.setProperty(property, height + 'px')
    else root.style.removeProperty(property)
  }
  const observer = new ResizeObserver(align)
  observer.observe(header, { box: 'border-box' })
  align()
  return () => {
    observer.disconnect()
    root.style.removeProperty(property)
  }
}
