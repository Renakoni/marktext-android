import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(', ')

interface BackgroundIsolationState {
  activeCount: number
  inert: string | null
  ariaHidden: string | null
}

// Overlapping modal transitions share background branches. Capture each
// branch's original attributes once and restore them after the final release.
const backgroundIsolationStates = new WeakMap<HTMLElement, BackgroundIsolationState>()

interface ModalFocusOptions {
  root: Ref<HTMLElement | null>
  initialFocus?: () => HTMLElement | null
  onEscape?: () => void
  restoreFocus?: boolean
  isolateBackground?: boolean
}

function restoreAttribute(element: HTMLElement, name: string, value: string | null) {
  if (value === null) {
    element.removeAttribute(name)
  } else {
    element.setAttribute(name, value)
  }
}

function isAvailable(element: HTMLElement) {
  if (
    element.matches(':disabled, input[type="hidden"]') ||
    element.closest('[hidden], [aria-hidden="true"], [inert]')
  ) return false
  // Older WebViews lack checkVisibility. A hidden ancestor removes all boxes.
  return element.checkVisibility?.({ checkVisibilityCSS: true }) ??
    (element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')
}

function focusCandidates(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
}

function isTabStop(element: HTMLElement) {
  return (!element.hasAttribute('tabindex') || element.tabIndex >= 0) && isAvailable(element)
}

export function trapModalTabKey(root: HTMLElement, event: KeyboardEvent) {
  if (event.key !== 'Tab') {
    return
  }

  // A long outline only needs visibility checks at the two ends.
  const candidates = focusCandidates(root)
  const first = candidates.find(isTabStop)
  if (!first) {
    event.preventDefault()
    // Every shared modal root has tabindex="-1", so it remains a focus sink
    // while all controls are temporarily disabled.
    root.focus({ preventScroll: true })
    return
  }

  const last = candidates.reverse().find(isTabStop)!
  const active = document.activeElement
  const focusIsOutside = !active || !root.contains(active)

  if (focusIsOutside || active === root) {
    event.preventDefault()
    const target = event.shiftKey ? last : first
    target.focus()
  } else if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

export function isolateModalBackground(modal: HTMLElement) {
  const isolatedElements: HTMLElement[] = []
  const boundary = modal.closest<HTMLElement>('.app-shell') ?? document.body
  let branch = modal

  while (branch !== boundary && branch.parentElement) {
    const parent = branch.parentElement
    for (const sibling of parent.children) {
      if (sibling === branch || !(sibling instanceof HTMLElement)) {
        continue
      }
      const existingState = backgroundIsolationStates.get(sibling)
      if (existingState) {
        existingState.activeCount += 1
      } else {
        backgroundIsolationStates.set(sibling, {
          activeCount: 1,
          inert: sibling.getAttribute('inert'),
          ariaHidden: sibling.getAttribute('aria-hidden'),
        })
      }
      isolatedElements.push(sibling)
      sibling.setAttribute('inert', '')
      sibling.setAttribute('aria-hidden', 'true')
    }
    branch = parent
  }

  let active = true
  return () => {
    if (!active) {
      return
    }
    active = false

    for (const element of isolatedElements.reverse()) {
      const state = backgroundIsolationStates.get(element)
      if (!state) {
        continue
      }
      state.activeCount -= 1
      if (state.activeCount > 0) {
        continue
      }
      restoreAttribute(element, 'inert', state.inert)
      restoreAttribute(element, 'aria-hidden', state.ariaHidden)
      backgroundIsolationStates.delete(element)
    }
  }
}

export function useModalFocus({
  root,
  initialFocus,
  onEscape,
  restoreFocus = true,
  isolateBackground = true,
}: ModalFocusOptions) {
  let previouslyFocused: HTMLElement | null = null
  let restoreBackground: (() => void) | null = null

  function deactivate() {
    restoreBackground?.()
    restoreBackground = null
    if (restoreFocus && previouslyFocused?.isConnected) {
      previouslyFocused.focus({ preventScroll: true })
    }
    previouslyFocused = null
  }

  function focusInitial() {
    const modal = root.value
    if (!modal) {
      return
    }
    const preferred = initialFocus?.()
    const target = preferred
      ? modal.contains(preferred) && isAvailable(preferred) ? preferred : modal
      : focusCandidates(modal).find(isTabStop) ?? modal
    target.focus({ preventScroll: target === modal })
  }

  function onModalKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return
    if (event.key === 'Escape' && onEscape) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) onEscape()
      return
    }
    const modal = root.value
    if (modal) {
      trapModalTabKey(modal, event)
    }
  }

  watch(root, (modal, previous) => {
    if (!modal) {
      deactivate()
      return
    }
    if (previous) {
      // A keyed replacement can skip the null ref. Keep the original opener.
      restoreBackground?.()
      restoreBackground = null
    } else {
      previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
    void nextTick(() => {
      if (root.value !== modal) {
        return
      }
      focusInitial()
      if (isolateBackground) {
        restoreBackground = isolateModalBackground(modal)
      }
    })
  }, { flush: 'post' })

  onBeforeUnmount(deactivate)

  return { focusInitial, onModalKeydown }
}
