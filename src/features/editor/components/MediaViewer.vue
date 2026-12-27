<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { AndroidDocuments, isAndroidDocumentAccessAvailable } from '../../../lib/androidDocuments'
import { useI18n } from '../../../lib/i18n'
import { useModalFocus } from '../../../lib/modalFocus'
import { diagramBlob, exportMediaPng, transformMedia, type EditorMedia, type ViewerPoint } from '../mediaViewer'

const props = defineProps<{ media: EditorMedia; dark: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const modal = ref<HTMLElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const image = ref<HTMLImageElement | null>(null)
const { onModalKeydown } = useModalFocus({ root: modal, onEscape: () => emit('close') })
const source = typeof props.media.source === 'string'
  ? props.media.source
  : URL.createObjectURL(diagramBlob(props.media.source))
const failed = ref(false)
const sharing = ref(false)
const originalAvailable = ref(false)
const shareFailed = ref<'original' | 'png' | null>(null)
// Image elements provide absolute URLs. A broken source should still show
// the preview error and a close button without throwing in the setup hook.
const canShare = isAndroidDocumentAccessAvailable() &&
  (/^(data:|blob:)/i.test(source) || source.startsWith(location.origin + '/'))

async function checkOriginal() {
  const original = props.media.original
  if (!canShare || !original) return
  try {
    const { mimeType } = await AndroidDocuments.getOriginalImageType({ source: original.source })
    originalAvailable.value = !!mimeType
  } catch {
    // A preview may outlive the original or its grant. PNG is still explicit.
    originalAvailable.value = false
  }
}

async function share(format: 'original' | 'png') {
  if (!image.value || sharing.value || failed.value) return
  sharing.value = true
  shareFailed.value = null
  try {
    if (format === 'original') {
      if (!props.media.original || !originalAvailable.value) return
      await AndroidDocuments.shareOriginalImage({ source: props.media.original.source })
    } else {
      const base64 = await exportMediaPng(props.media, image.value, props.dark)
      if (modal.value?.isConnected) await AndroidDocuments.sharePng({ base64 })
    }
  } catch {
    shareFailed.value = format
  } finally {
    sharing.value = false
  }
}

const center = { x: 0, y: 0 }
const view = ref({ ...center, scale: 1 })
const pointers = new Map<number, ViewerPoint>()
let observer: ResizeObserver | undefined

function reset() {
  view.value = { ...center, scale: 1 }
}

function zoom(factor: number, from = center, to = center) {
  if (!stage.value || !image.value) return
  view.value = transformMedia(view.value, from, to, factor, stage.value.getBoundingClientRect(), image.value)
}

function gesture() {
  const [a, b = a] = pointers.values()
  return {
    midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  }
}

function point(event: PointerEvent) {
  const rect = stage.value!.getBoundingClientRect()
  return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 }
}

function start(event: PointerEvent) {
  if (event.button !== 0 || pointers.size >= 2) return
  stage.value!.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, point(event))
}

function move(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return
  const before = gesture()
  pointers.set(event.pointerId, point(event))
  const after = gesture()
  zoom(before.distance ? after.distance / before.distance : 1, before.midpoint, after.midpoint)
}

onMounted(() => {
  observer = new ResizeObserver(reset)
  observer.observe(stage.value!)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  if (typeof props.media.source !== 'string') URL.revokeObjectURL(source)
})
</script>

<template>
  <section
    ref="modal"
    class="media-viewer"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    :aria-label="media.label"
    data-testid="media-viewer"
    @keydown="onModalKeydown"
  >
    <header>
      <button
        class="icon-button"
        type="button"
        :aria-label="t('editor.viewer.close')"
        data-testid="viewer-close"
        @click="emit('close')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <strong dir="auto">{{ media.label }}</strong>
      <button
        v-if="canShare"
        class="icon-button share-png"
        type="button"
        :disabled="sharing || failed"
        :aria-label="t('editor.viewer.sharePng')"
        data-testid="viewer-share-png"
        @click="share('png')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="18" cy="6" r="2.5" />
          <circle cx="18" cy="18" r="2.5" />
          <path d="M8 11l8-4M8 13l8 4" />
        </svg>
        PNG
      </button>
    </header>
    <div
      ref="stage"
      class="media-stage"
      data-testid="viewer-stage"
      @pointerdown="start"
      @pointermove="move"
      @lostpointercapture="pointers.delete($event.pointerId)"
      @pointercancel="pointers.delete($event.pointerId)"
      @pointerup="pointers.delete($event.pointerId)"
      @dblclick="view.scale === 1 ? zoom(2) : reset()"
    >
      <p v-if="failed" role="alert">{{ t('editor.viewer.failed') }}</p>
      <img
        v-else
        ref="image"
        :src="source"
        :alt="media.label"
        draggable="false"
        :style="{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }"
        @load="checkOriginal"
        @error="failed = true"
      >
    </div>
    <footer>
      <p v-if="shareFailed" role="alert">
        {{ t(shareFailed === 'original' ? 'editor.viewer.originalFailed' : 'editor.viewer.shareFailed') }}
      </p>
      <div v-if="media.original && originalAvailable && !failed" class="original-image">
        <span id="viewer-original-note">
          {{ t(media.original.linked ? 'editor.viewer.linked' : 'editor.viewer.imported') }}
          · {{ t('editor.viewer.metadata') }}
        </span>
        <button
          type="button"
          data-testid="viewer-share-original"
          aria-describedby="viewer-original-note"
          :disabled="sharing"
          @click="share('original')"
        >
          {{ t('editor.viewer.shareOriginal') }}
        </button>
      </div>
      <button
        class="icon-button"
        type="button"
        :disabled="view.scale <= 1"
        :aria-label="t('editor.viewer.zoomOut')"
        data-testid="viewer-zoom-out"
        @click="zoom(1 / 1.5)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
      </button>
      <button
        class="viewer-fit"
        type="button"
        :aria-label="t('editor.viewer.fit')"
        aria-describedby="viewer-zoom-level"
        data-testid="viewer-fit"
        @click="reset"
      >
        <span id="viewer-zoom-level">{{ Math.round(view.scale * 100) }}%</span>
      </button>
      <button
        class="icon-button"
        type="button"
        :disabled="failed"
        :aria-label="t('editor.viewer.zoomIn')"
        data-testid="viewer-zoom-in"
        @click="zoom(1.5)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
      </button>
    </footer>
  </section>
</template>

<style scoped>
.media-viewer {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr);
  padding-block: env(safe-area-inset-top, 0px) env(safe-area-inset-bottom, 0px);
  background: var(--surface);
  color: var(--text);
}
header, footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
}
strong {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
}
.share-png {
  display: inline-flex;
  align-items: center;
  width: auto;
  gap: 6px;
  padding-inline: 8px;
  font-size: 0.875rem;
}
footer { justify-content: center; flex-wrap: wrap; max-height: 45vh; overflow: auto; }
footer p { width: 100%; margin: 0; text-align: center; color: var(--danger); }
.original-image {
  display: flex;
  align-items: center;
  gap: 12px;
  width: min(100%, 30rem);
  color: var(--text-muted);
  font-size: 0.8125rem;
  line-height: 1.4;
}
.original-image span { flex: 1; overflow-wrap: anywhere; }
.original-image button {
  max-width: 52%;
  min-height: var(--touch-target);
  padding: 8px 12px;
  border: 0;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-size: 0.875rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.viewer-fit {
  min-width: 72px;
  min-height: var(--touch-target);
  border: 0;
  color: inherit;
  background: transparent;
  font-variant-numeric: tabular-nums;
}
.media-stage {
  display: grid;
  place-items: center;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  overflow: hidden;
  touch-action: none;
  user-select: none;
}
img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}
</style>
