import React, { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePhone, sheetAtOpen, useVisibleViewport } from './adaptive'
import * as Check from '@radix-ui/react-checkbox'
import * as Choice from '@radix-ui/react-select'
import * as Popup from '@radix-ui/react-popover'
import * as Disclosure from '@radix-ui/react-collapsible'
import * as Dialog from '@radix-ui/react-dialog'
import { Button, Input, Label, Textarea } from './basic'
import type { BusinessControls, SelectProps, SheetProps } from './contract'

// A portal outside a native modal is inert. Resolve the live host on each open,
// including when DSH itself owns the mobile sidebar dialog.
function portalHost(node: HTMLElement | null) {
  return node?.closest<HTMLElement>('dialog[open], [role="dialog"][aria-modal="true"]') ?? undefined
}

function PanelHeader({ label, onClose }: Pick<SheetProps, 'label' | 'onClose'>) {
  return <header className="bui-panel-head"><strong>{label}</strong>
    <Button type="button" aria-label="关闭" onClick={onClose}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14"/></svg>
    </Button>
  </header>
}

function BottomSheet({ label, children, onClose }: SheetProps) {
  return <Modal label={label} className="bui-modal bui-sheet" onClose={onClose} closeOnBackdrop>
    <PanelHeader label={label} onClose={onClose} />
    <div className="bui-sheet-content">{children}</div>
  </Modal>
}

function SheetOptions({ id, label, options, value, placeholder, onValueChange }: SelectProps & { id: string; placeholder: string }) {
  function item(key: string, text: string) {
    return <Button key={key} type="button" role="option" aria-selected={key === value} tabIndex={key === value ? 0 : -1}
      className="bui-option" data-state={key === value ? 'checked' : 'unchecked'} onClick={() => onValueChange(key)}>{text}</Button>
  }
  return <div id={id} role="listbox" aria-label={label} onKeyDown={event => {
    const items = event.currentTarget.children
    const index = Array.prototype.indexOf.call(items, event.target)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? Math.min(index + 1, items.length - 1)
      : event.key === 'ArrowUp' ? Math.max(0, index - 1) : -1
    if (next < 0) return
    event.preventDefault()
    const option = items[next] as HTMLElement
    option.focus()
  }}>
    {item('', placeholder)}{options.map(option => item(option.value, option.label))}
  </div>
}

function Select({ label, options, value, placeholder = '请选择', onValueChange, disabled, required }: SelectProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [open, setOpen] = useState<'sheet' | 'menu' | null>(null)
  const selected = options.find(option => option.value === value)
  useLayoutEffect(() => { if (disabled) setOpen(null) }, [disabled])
  function choose(next: string) {
    setOpen(null)
    if (!disabled && next !== value) onValueChange(next)
  }
  // Radix reserves the empty string. Namespace every real value so even a
  // business ID equal to the clear action cannot collide with it.
  return <Choice.Root value={selected ? `v:${selected.value}` : ''} disabled={disabled} required={required}
    open={open === 'menu' && !disabled} onOpenChange={show => setOpen(show ? sheetAtOpen() ? 'sheet' : 'menu' : null)}
    onValueChange={key => choose(key === 'clear' ? '' : key.slice(2))}>
    <Choice.Trigger ref={trigger} className="oui-select" aria-label={label} aria-required={required}
      {...(open === 'sheet' && { 'aria-controls': id, 'aria-expanded': true })}>
      <Choice.Value placeholder={placeholder}>{selected?.label}</Choice.Value>
    </Choice.Trigger>
    <Choice.Portal container={portalHost(trigger.current)}>
      <Choice.Content className="bui-options" position="popper" sideOffset={4} collisionPadding={8} align="start" aria-label={label}>
        <Choice.Viewport>
          <Choice.Item className="bui-option" value="clear"><Choice.ItemText>{placeholder}</Choice.ItemText></Choice.Item>
          {options.map(option => <Choice.Item className="bui-option" key={option.value} value={`v:${option.value}`}>
            <Choice.ItemText>{option.label}</Choice.ItemText>
          </Choice.Item>)}
        </Choice.Viewport>
      </Choice.Content>
    </Choice.Portal>
    {open === 'sheet' && !disabled && createPortal(
      <BottomSheet label={`选择${label}`} onClose={() => setOpen(null)}>
        <SheetOptions id={id} label={label} placeholder={placeholder} options={options} value={selected?.value ?? ''}
          onValueChange={choose} />
      </BottomSheet>, portalHost(trigger.current) ?? document.body)}
  </Choice.Root>
}

const Checkbox: BusinessControls['Checkbox'] = ({ checked, onCheckedChange, disabled, children, className = 'oui-check' }) =>
  <Check.Root className={className} checked={checked} disabled={disabled} onCheckedChange={v => onCheckedChange(v === true)}>
    <span className="bui-check-mark" aria-hidden="true"><Check.Indicator>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 6l3 3 5-6"/></svg>
    </Check.Indicator></span>
    <span>{children}</span>
  </Check.Root>

const Popover: BusinessControls['Popover'] = ({ trigger, label, children, presentation = 'auto' }) => {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<'sheet' | 'bubble' | null>(null)
  const sheetId = useId()
  const hint = presentation === 'hint' || (presentation === 'auto' && typeof children === 'string' && children.length <= 80)
  return <Popup.Root open={!!open} onOpenChange={show => {
    const sheet = show && !hint && sheetAtOpen()
    if (sheet) ref.current?.focus({ preventScroll: true })
    setOpen(show ? sheet ? 'sheet' : 'bubble' : null)
  }}>
    <Popup.Trigger asChild ref={ref} {...(open === 'sheet' && { 'aria-controls': sheetId })}>{trigger}</Popup.Trigger>
    {open === 'sheet' ? createPortal(
      <BottomSheet label={label} onClose={() => setOpen(null)}><div id={sheetId}>{children}</div></BottomSheet>, portalHost(ref.current) ?? document.body)
      : <Popup.Portal container={portalHost(ref.current)}>
        <Popup.Content className="bui-popover" sideOffset={4} collisionPadding={8} aria-label={label}>{children}</Popup.Content>
      </Popup.Portal>}
  </Popup.Root>
}

export const Collapsible: BusinessControls['Collapsible'] = ({ trigger, children, className }) =>
  <Disclosure.Root className={className}>
    <Disclosure.Trigger className="bui-disclosure">{trigger}</Disclosure.Trigger>
    <Disclosure.Content>{children}</Disclosure.Content>
  </Disclosure.Root>

// Radix coordinates nested dismissals. The native top layer owns inertness,
// focus containment and the backdrop above the host's own mobile modal.
export const Modal: BusinessControls['Dialog'] = ({ label, className, children, onClose, onKeyDown, closeOnBackdrop, presentation = 'auto' }) => {
  const ref = useRef<HTMLDialogElement>(null)
  const phone = usePhone()
  const [form, setForm] = useState(false)
  useLayoutEffect(() => {
    if (!phone || className || presentation !== 'auto') return
    const node = ref.current!
    // Portals for child dialogs and popovers also live inside this dialog.
    const detect = () => {
      const fields = node.querySelectorAll('form,textarea,input:not([type=hidden])')
      setForm(Array.from(fields).some(field => field.closest('dialog,[role=dialog]') === node))
    }
    detect()
    const observer = new MutationObserver(detect)
    observer.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ['type'] })
    return () => observer.disconnect()
  }, [phone, className, presentation])
  useVisibleViewport(ref)
  const close = useRef(onClose)
  useLayoutEffect(() => { close.current = onClose })
  useLayoutEffect(() => {
    const dialog = ref.current!
    try { dialog.showModal() } catch { close.current(); return }
    // A method="dialog" submission bypasses Radix. Ignore a queued cleanup
    // event after StrictMode reopens the same node, and never notify on teardown.
    function nativeClose() {
      if (dialog.open) return
      dialog.removeEventListener('close', nativeClose)
      close.current()
    }
    dialog.addEventListener('close', nativeClose)
    dialog.querySelector<HTMLElement>('.bui-sheet-content > [role=listbox] > [aria-selected=true]')?.focus()
    return () => {
      dialog.removeEventListener('close', nativeClose)
      dialog.close()
    }
  }, [])
  return <Dialog.Root open modal={false} onOpenChange={open => { if (!open) onClose() }}>
    <Dialog.Content asChild aria-label={label} aria-describedby={undefined}
      onEscapeKeyDown={event => {
        // A nested native dialog takes focus before Radix updates its layer
        // stack. An immediate Esc must target that dialog, never its parent.
        const active = document.activeElement?.closest<HTMLDialogElement>('dialog[open]')
        if (!event.defaultPrevented && active && active !== ref.current) {
          event.preventDefault()
          if (active.requestClose) active.requestClose()
          else if (active.dispatchEvent(new Event('cancel', { cancelable: true }))) active.close()
        }
      }}
      onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
      onInteractOutside={event => event.preventDefault()}>
      <dialog ref={ref} className={className ?? 'bui-modal'} data-bui-phone={phone || undefined}
        data-presentation={presentation === 'auto' && form ? 'form' : presentation}
        onKeyDown={event => { if ((event.target as Element).closest('dialog') === ref.current) onKeyDown?.(event) }}
        onCancel={event => {
          if (event.target !== event.currentTarget) return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
        onClick={event => {
          if (!closeOnBackdrop || event.target !== event.currentTarget) return
          const rect = event.currentTarget.getBoundingClientRect()
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
        }}>
        {!className && <PanelHeader label={label} onClose={onClose} />}
        {children}
      </dialog>
    </Dialog.Content>
  </Dialog.Root>
}

const FormButton: BusinessControls['Button'] = ({ className = 'bui-form-button', type = 'button', ...props }) =>
  <Button className={className} type={type} {...props} />

export const controls: BusinessControls = Object.freeze({
  version: '1.0', Button: FormButton, Input, Label, Textarea, Select, Checkbox, Popover, Collapsible, Dialog: Modal, BottomSheet,
})
