<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getEditorViewport, intersectsEditorViewport, observeEditorViewport } from '../editorViewport'
import { computeSelectionToolbarPlacement, getDomSelectionSnapshot } from '../selectionToolbar'
import { openExternalUrl } from '../../../lib/externalLinks'
import { LINK_WRAPPER_SELECTOR, getOpenableLinkTarget, readLinkWrapperHref } from '../linkTargets'
import { copyTextToClipboard } from '../../../lib/clipboard'
import { useI18n } from '../../../lib/i18n'

const props = defineProps<{
  editorReady: boolean
  // A sheet or prompt owns the surface: the overlay stands down like the
  // selection toolbar does.
  suspended: boolean
  // A long-press caret session already shows the selection toolbar; never
  // stack a second floating bar over it.
  caretSession: boolean
  // The stable editor containment root (Muya replaces the inner host on init).
  host: HTMLElement | null
  // The linkPopup preference applies only to automatic caret actions.
  enabled: boolean
}>()

interface LinkHit {
  element: HTMLElement
  target: string
}

const { t } = useI18n()
const visible = ref(false)
const left = ref(0)
const top = ref(0)
const placement = ref<'above' | 'below'>('above')
const overlayElement = ref<HTMLElement | null>(null)
const pressedId = ref<'open' | 'copy' | null>(null)
const copyResult = ref<'copied' | 'failed' | null>(null)
const openFailed = ref(false)
let copyTimer: number | null = null
let frameId: number | null = null
let shown: LinkHit | null = null
let opening: LinkHit | null = null
// A failed reading tap or modifier click needs a copy action even when the
// user has opted out of the automatic editing popup.
let fallback: LinkHit | null = null

function clearCopyResult() {
  copyResult.value = null
  if (copyTimer !== null) {
    window.clearTimeout(copyTimer)
    copyTimer = null
  }
}

function hide() {
  visible.value = false
  shown = fallback = null
  pressedId.value = null
  openFailed.value = false
  clearCopyResult()
}

function resolveLink(node: Element | null): LinkHit | null {
  const element = node?.closest<HTMLElement>(LINK_WRAPPER_SELECTOR + ', a[href]')
  if (!props.editorReady || props.suspended || !element?.isConnected || !props.host?.contains(element)) {
    return null
  }
  const target = getOpenableLinkTarget(readLinkWrapperHref(element))
  return target ? { element, target } : null
}

function sameLink(a: LinkHit, b: LinkHit | null) {
  return a.element === b?.element && a.target === b.target
}

function currentLink() {
  const selection = document.getSelection()
  if (props.caretSession || selection?.isCollapsed === false) return null
  if (fallback) return sameLink(fallback, resolveLink(fallback.element)) ? fallback : null
  const node = selection?.anchorNode
  if (!props.enabled || !node) return null
  return resolveLink(node instanceof Element ? node : node.parentElement)
}

function updateFromSelection() {
  const hit = currentLink()
  if (!hit || !props.host) {
    hide()
    return
  }

  const viewport = getEditorViewport(props.host)
  const rect = fallback
    ? hit.element.getBoundingClientRect()
    : getDomSelectionSnapshot(props.host)?.rect
  if (!rect || !intersectsEditorViewport(rect, viewport)) {
    hide()
    return
  }

  if (!shown || !sameLink(shown, hit)) {
    clearCopyResult()
    openFailed.value = Boolean(fallback)
    shown = hit
  }

  const box = overlayElement.value
    ? { width: overlayElement.value.offsetWidth, height: overlayElement.value.offsetHeight }
    : { width: 109, height: 54 }
  const placed = computeSelectionToolbarPlacement(rect, box, viewport)
  left.value = placed.left
  top.value = placed.top
  placement.value = placed.placement
  if (!visible.value) {
    visible.value = true
    scheduleUpdate()
  }
}

function scheduleUpdate() {
  if (frameId !== null) {
    return
  }

  frameId = window.requestAnimationFrame(() => {
    frameId = null
    updateFromSelection()
  })
}

// Touch path mirrors the selection toolbar: the container prevents touchstart
// so a tap can never collapse or move the caret out of the link (which would
// hide the overlay mid-tap); commands fire from a guarded touchend.
function releasedInside(event: TouchEvent) {
  const touch = event.changedTouches[0]
  const target = event.currentTarget
  if (!touch || !(target instanceof HTMLElement)) {
    return false
  }

  const rect = target.getBoundingClientRect()
  return (
    touch.clientX >= rect.left &&
    touch.clientX <= rect.right &&
    touch.clientY >= rect.top &&
    touch.clientY <= rect.bottom
  )
}

async function launch(hit: LinkHit, direct: boolean) {
  if (opening && sameLink(opening, hit)) return
  opening = hit
  const opened = await openExternalUrl(hit.target)
  if (opening !== hit) return
  opening = null
  if (!sameLink(hit, resolveLink(hit.element))) return
  if (opened) {
    if (fallback) hide()
    openFailed.value = false
    return
  }

  if (direct) {
    fallback = hit
  } else if (hit !== shown || !sameLink(hit, currentLink())) {
    return
  }
  openFailed.value = true
  scheduleUpdate()
}

function followLink(element: Element) {
  const hit = resolveLink(element)
  if (hit) void launch(hit, true)
}

defineExpose({ followLink })

function openLink(event: MouseEvent | TouchEvent) {
  if (event.isTrusted && shown && sameLink(shown, currentLink())) {
    void launch(shown, false)
  }
}

async function copyLink() {
  const hit = shown
  if (!hit || !sameLink(hit, currentLink())) return
  const written = await copyTextToClipboard(hit.target)
  // A second occurrence of the same URL has its own feedback.
  if (hit !== shown || !sameLink(hit, currentLink())) return
  clearCopyResult()
  copyResult.value = written ? 'copied' : 'failed'
  copyTimer = window.setTimeout(clearCopyResult, 1800)
}

function dismissFallback(event: Event) {
  if (event.target instanceof Node && overlayElement.value?.contains(event.target)) return
  opening = null
  if (fallback) hide()
}

function openFromTouch(event: TouchEvent) {
  pressedId.value = null
  if (releasedInside(event)) {
    openLink(event)
  }
}

function copyFromTouch(event: TouchEvent) {
  pressedId.value = null
  if (releasedInside(event)) {
    void copyLink()
  }
}

watch(() => props.host, (host, _, onCleanup) => {
  if (host) onCleanup(observeEditorViewport(host, scheduleUpdate))
}, { immediate: true })

onMounted(() => {
  document.addEventListener('pointerdown', dismissFallback, true)
  document.addEventListener('keydown', dismissFallback, true)
  document.addEventListener('selectionchange', scheduleUpdate)
  document.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true })
  scheduleUpdate()
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', dismissFallback, true)
  document.removeEventListener('keydown', dismissFallback, true)
  document.removeEventListener('selectionchange', scheduleUpdate)
  document.removeEventListener('scroll', scheduleUpdate, { capture: true })
  if (frameId !== null) {
    window.cancelAnimationFrame(frameId)
    frameId = null
  }
  opening = null
  hide()
})

watch(
  () =>
    [props.editorReady, props.suspended, props.caretSession, props.host, props.enabled] as const,
  () => {
    opening = null
    hide()
    scheduleUpdate()
  },
)

watch([openFailed, copyResult], scheduleUpdate)
</script>

<template>
  <div
    v-if="visible"
    ref="overlayElement"
    class="link-action-overlay"
    :class="`is-${placement}`"
    :style="{ left: `${left}px`, top: `${top}px` }"
    role="toolbar"
    :aria-label="t('editor.link.overlayLabel')"
    data-testid="link-action-overlay"
    @touchstart.prevent
    @mousedown.prevent
  >
    <span
      v-if="copyResult === 'failed' || openFailed"
      class="link-action-status"
      role="status"
      data-testid="link-action-status"
    >
      {{ copyResult === 'failed' ? t('editor.link.copyFailed') : t('editor.link.openFailed') }}
    </span>
    <button
      class="link-action-button"
      :class="{ 'is-pressed': pressedId === 'open' }"
      type="button"
      :aria-label="t('editor.link.open')"
      :title="t('editor.link.open')"
      data-testid="link-action-open"
      @touchstart="pressedId = 'open'"
      @touchcancel="pressedId = null"
      @touchend.prevent="openFromTouch"
      @click="openLink"
    >
      <svg class="link-action-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 4h6v6" />
        <path d="M20 4l-8 8" />
        <path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
      </svg>
    </button>
    <button
      class="link-action-button"
      :class="{ 'is-pressed': pressedId === 'copy', 'has-label': openFailed }"
      type="button"
      :aria-label="copyResult === 'copied' ? t('editor.link.copied') : t('editor.link.copy')"
      :title="copyResult === 'copied' ? t('editor.link.copied') : t('editor.link.copy')"
      data-testid="link-action-copy"
      @touchstart="pressedId = 'copy'"
      @touchcancel="pressedId = null"
      @touchend.prevent="copyFromTouch"
      @click="copyLink"
    >
      <svg
        v-if="copyResult === 'copied'"
        class="link-action-icon link-action-icon-check"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M5 12.5l4.5 4.5L19 7" />
      </svg>
      <svg v-else class="link-action-icon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="9" y="8" width="10" height="12" rx="2" />
        <path d="M5 16V6a2 2 0 0 1 2-2h8" />
      </svg>
      <span v-if="openFailed">{{ copyResult === 'copied' ? t('editor.link.copied') : t('editor.link.copy') }}</span>
    </button>
  </div>
</template>

<style scoped>
.link-action-overlay {
  position: fixed;
  z-index: 24;
  display: flex;
  align-items: center;
  gap: 3px;
  max-width: calc(100vw - 16px);
  padding: 2px 4px;
  border: var(--hairline) solid var(--float-border-color);
  border-radius: var(--radius);
  background: var(--surface-raised);
  box-shadow: var(--shadow-float);
  user-select: none;
  -webkit-user-select: none;
  touch-action: manipulation;
  animation: link-action-overlay-in var(--dur-quick) var(--ease-out);
}

@keyframes link-action-overlay-in {
  from {
    opacity: 0;
    transform: translateY(2px) scale(0.98);
  }
}

.link-action-status {
  max-width: 14em;
  padding-inline: 8px;
  color: var(--text);
  font-size: 0.875rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.link-action-button {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--touch-target);
  min-height: var(--touch-target);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  touch-action: manipulation;
  transition: background-color var(--dur-standard) var(--ease-out);
}

.link-action-button.has-label {
  display: flex;
  gap: 6px;
  width: auto;
  max-width: 45%;
  padding-inline: 8px;
  font-size: 0.875rem;
  color: var(--accent-strong);
  overflow-wrap: anywhere;
}

.link-action-button:active,
.link-action-button.is-pressed {
  background: var(--accent-tint-11);
  transition-duration: 0ms;
}

.link-action-button:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

@media (prefers-reduced-motion: reduce) {
  .link-action-overlay {
    animation: none;
  }
}

.link-action-icon {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.link-action-icon-check {
  /* State icon on a floating surface: accent-strong keeps it >=3:1. */
  color: var(--accent-strong);
}
</style>
