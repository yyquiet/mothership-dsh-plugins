import { useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react'

// Container queries control density. Only the space available to a top-layer
// overlay and the input device determine whether to use phone navigation.
const compactViewport = '(width < 768px), (height < 480px) and (width < 960px)'
const coarsePointer = '(pointer: coarse)'
const listeners = new Set<() => void>()
let compact = false
let touchInput = false
let compactNavigation = false
let stop: (() => void) | undefined

function observe() {
  const small = window.matchMedia(compactViewport)
  const coarse = window.matchMedia(coarsePointer)
  const touch = window.matchMedia('(any-pointer: coarse)')
  const fine = window.matchMedia('(any-pointer: fine), (hover: hover)')
  let recent: 'touch' | 'pointer' | undefined
  function update() {
    const hybrid = (touch.matches || coarse.matches) && fine.matches
    touchInput = hybrid && recent ? recent === 'touch' : coarse.matches
    // Never replace a navigation button between pointerdown and click.
    // Hybrid devices use the primary pointer for the persistent toolbar.
    const navigation = small.matches && coarse.matches
    if (compact === small.matches && compactNavigation === navigation) return
    compact = small.matches
    compactNavigation = navigation
    listeners.forEach(listener => listener())
  }
  function pointer(event: PointerEvent) {
    recent = event.pointerType === 'touch' ? 'touch' : 'pointer'
    update()
  }
  function keyboard(event: KeyboardEvent) {
    if (event.key === 'Tab' || event.key === 'Enter' || event.key.startsWith('Arrow') || event.key === ' ') {
      recent = 'pointer'
      update()
    }
  }
  const queries = [small, coarse, touch, fine]
  for (const query of queries) query.addEventListener('change', update)
  window.addEventListener('pointerdown', pointer, true)
  window.addEventListener('keydown', keyboard, true)
  update()
  return () => {
    for (const query of queries) query.removeEventListener('change', update)
    window.removeEventListener('pointerdown', pointer, true)
    window.removeEventListener('keydown', keyboard, true)
  }
}

function subscribe(listener: () => void) {
  if (!listeners.size) stop = observe()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) { stop?.(); stop = undefined; compact = touchInput = compactNavigation = false }
  }
}

// Capture the very first touch even if the transcript only contains images.
export function observeInput() {
  return subscribe(() => {})
}

export function useCompactNavigation() {
  return useSyncExternalStore(subscribe, () => compactNavigation, () => false)
}

// A dialog keeps the opening input mode, even across a wide viewport where
// both modes look alike. Only viewport changes can move the open panel.
export function usePhone() {
  const [touchAtOpen] = useState(() => stop ? touchInput : typeof window !== 'undefined' && window.matchMedia(coarsePointer).matches)
  const small = useSyncExternalStore(subscribe, () => compact, () => false)
  return small && touchAtOpen
}

// Decide at activation, including the first tap on a hybrid device. A sheet
// already in use must not remount when the keyboard or pointer changes.
export function sheetAtOpen() {
  return compact && touchInput
}

export function useVisibleViewport(ref: RefObject<HTMLDialogElement | null>) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const node = ref.current
    if (!viewport || !node) return
    function fit() {
      if (!node || !viewport) return
      // Leave pinch zoom and pan to the browser.
      const zoom = viewport.scale !== 1
      node.style.setProperty('--bui-visible-height', zoom ? '100dvh' : `${viewport.height}px`)
      node.style.setProperty('--bui-visible-top', zoom ? '0px' : `${viewport.offsetTop}px`)
    }
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
    }
  }, [ref])
}
