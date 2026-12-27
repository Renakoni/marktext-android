<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import DocumentDeleteConfirmSheet from './components/DocumentDeleteConfirmSheet.vue'
import DocumentRenameSheet from './components/DocumentRenameSheet.vue'
import DocumentSelectionBar from './components/DocumentSelectionBar.vue'
import { useLongPress } from './useLongPress'
import type { HomeDocumentItem } from './homeDocuments'
import { getAndroidDocumentUserMessage } from '../../lib/androidDocuments'
import { isCloudSourceUri, parseCloudSourceUri } from '../../lib/cloudDocumentUris'
import { getCloudRenameTarget, type CloudRenameTarget } from '../../lib/cloudDocuments'
import { stripMarkdownExtension } from '../../lib/documentState'
import { translateKnownText, useI18n } from '../../lib/i18n'

interface Props {
  continueDocument: HomeDocumentItem | null
  pinnedDocuments: HomeDocumentItem[]
  earlierDocuments: HomeDocumentItem[]
  /** Documents beyond the resting recency cap; 0 hides the expander (#151). */
  hiddenDocumentCount: number
  emptyState: 'empty' | 'hidden' | 'unavailable'
  canManageSelection: boolean
  notice: string | null
  selectionActive: boolean
  selectionCount: number
  selectedIds: ReadonlySet<string>
  allSelectedPinned: boolean
  // Sheet visibility lives in App so the Android back button can dismiss a
  // sheet without also clearing the selection behind it.
  deleteSheetOpen: boolean
  renameSheetOpen: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  openDocument: [id: string]
  openFile: []
  newDocument: []
  showAllDocuments: []
  selectDocument: [id: string]
  toggleDocument: [id: string]
  exitSelection: []
  pinSelected: []
  deleteSelected: []
  shareSelected: []
  renameSelected: [id: string, name: string, cloudTarget: CloudRenameTarget | null]
  'update:deleteSheetOpen': [open: boolean]
  'update:renameSheetOpen': [open: boolean]
}>()

const { t } = useI18n()
const homeScreen = ref<HTMLElement | null>(null)

const longPress = useLongPress({
  onLongPress: id => emit('selectDocument', id),
})

const documentSections = computed(() =>
  [
    { key: 'pinned', label: t('home.pinned'), items: props.pinnedDocuments, pinned: true },
    { key: 'earlier', label: t('home.earlier'), items: props.earlierDocuments, pinned: false },
  ].filter(section => section.items.length > 0),
)

const allDocuments = computed(() => {
  const items = [...props.pinnedDocuments, ...props.earlierDocuments]
  return props.continueDocument ? [props.continueDocument, ...items] : items
})

const selectedDocuments = computed(() =>
  allDocuments.value.filter(item => props.selectedIds.has(item.id)),
)

const selectedDraftCount = computed(
  () => selectedDocuments.value.filter(item => item.kind === 'local-draft').length,
)
const selectedFileCount = computed(() => props.selectionCount - selectedDraftCount.value)
const removalLabel = computed(() => {
  if (!selectedDraftCount.value) return t('home.selection.remove')
  return selectedFileCount.value ? t('home.delete.mixed') : t('home.selection.delete')
})

const renameTarget = computed(() =>
  selectedDocuments.value.length === 1 ? selectedDocuments.value[0] : null,
)

const menuOpen = defineModel<boolean>('selectionMenuOpen', { required: true })
const cloudTarget = ref<CloudRenameTarget | null>(null)
const renameNotice = ref<string | null>(null)
const canRename = computed(() => {
  const target = renameTarget.value
  if (!target || target.canWrite === false || !props.canManageSelection) return false
  return !isCloudSourceUri(target.sourceUri) || !!cloudTarget.value
})

// Check permissions only on demand. Keep the verified version while the
// rename sheet is open, and discard late answers from a previous menu.
watch([menuOpen, renameTarget], async ([open, target], _, onCleanup) => {
  renameNotice.value = null
  if (!open) return
  cloudTarget.value = null
  const cloud = parseCloudSourceUri(target?.sourceUri)
  if (!cloud || !target?.canWrite || !props.canManageSelection) return

  let current = true
  onCleanup(() => { current = false })
  renameNotice.value = t('cloudBrowser.loading')
  try {
    const result = await getCloudRenameTarget(cloud.provider, cloud.fileId)
    if (!current) return
    cloudTarget.value = result
    renameNotice.value = null
  } catch (error) {
    if (current) renameNotice.value = getAndroidDocumentUserMessage(error)
  }
})

// Renaming edits the document's own name — for device files that is the file
// name, which can differ from a heading-derived list title.
const renameFileName = computed(() =>
  cloudTarget.value?.displayName ?? renameTarget.value?.displayName ?? '',
)

function isSelected(id: string) {
  return props.selectedIds.has(id)
}

function onDocumentClick(id: string) {
  if (longPress.consumeLongPressClick()) {
    return
  }

  if (props.selectionActive) {
    emit('toggleDocument', id)
  } else {
    emit('openDocument', id)
  }
}

// The show-all button removes itself once nothing is hidden, which would
// drop keyboard/switch-access focus to <body> and force a full re-traverse.
// Snapshot the visible ids at activation; when the list grows, hand focus
// to the first newly revealed row and announce the growth politely.
const preExpandIds = ref<Set<string> | null>(null)
const revealedAnnouncement = ref('')

function showAllDocuments() {
  preExpandIds.value = new Set(allDocuments.value.map(item => item.id))
  emit('showAllDocuments')
}

watch(allDocuments, documents => {
  const before = preExpandIds.value
  if (!before) {
    return
  }
  preExpandIds.value = null

  const revealedCount = documents.filter(item => !before.has(item.id)).length
  if (revealedCount === 0) {
    return
  }
  revealedAnnouncement.value = t('home.documentsRevealed', { count: revealedCount })
  void nextTick(() => {
    // First newly revealed row in DOM order — under title or ascending
    // sorts revealed records interleave rather than append.
    const rows
      = homeScreen.value?.querySelectorAll<HTMLElement>('[data-doc-id]') ?? []
    for (const row of rows) {
      const id = row.dataset.docId
      if (id && !before.has(id)) {
        row.focus()
        break
      }
    }
  })
})

function confirmDelete() {
  emit('update:deleteSheetOpen', false)
  emit('deleteSelected')
}

function submitRename(name: string) {
  const target = renameTarget.value
  emit('update:renameSheetOpen', false)
  if (target) {
    emit('renameSelected', target.id, name, cloudTarget.value)
  }
}

watch(
  () => props.selectionActive,
  active => {
    if (!active) {
      longPress.cancel()
    }
  },
)

watch(
  () => props.renameSheetOpen,
  (open, wasOpen) => {
    if (!open && wasOpen) {
      void nextTick(() => {
        homeScreen.value
          ?.querySelector<HTMLElement>('[data-testid="home-selection-menu"]')
          ?.focus({ preventScroll: true })
      })
    }
  },
)
</script>

<template>
  <section
    ref="homeScreen"
    class="home-screen"
    :aria-label="t('home.documents.aria')"
    data-testid="documents-screen"
  >
    <header class="home-top" :class="{ 'is-selecting': selectionActive }">
      <Transition name="home-top-swap" mode="out-in">
        <DocumentSelectionBar
          v-if="selectionActive"
          key="selection"
          v-model:menu-open="menuOpen"
          :can-manage="canManageSelection"
          :removal-label="removalLabel"
          :removes-only="!selectedDraftCount"
          :can-rename="canRename"
          :rename-notice="renameNotice && translateKnownText(renameNotice)"
          :count="selectionCount"
          :all-pinned="allSelectedPinned"
          @exit="emit('exitSelection')"
          @pin="emit('pinSelected')"
          @request-delete="emit('update:deleteSheetOpen', true)"
          @share="emit('shareSelected')"
          @request-rename="emit('update:renameSheetOpen', true)"
        />
        <div v-else key="default" class="home-top-default">
          <div>
            <h1>MarkText</h1>
          </div>
          <div class="home-actions">
            <button
              class="home-open-button"
              type="button"
              data-testid="open-file-button"
              @click="emit('openFile')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 6h12M4 12h12M4 18h8" />
                <path d="M16 14l4 4-4 4" />
                <path d="M20 18h-6" />
              </svg>
              {{ t('home.open') }}
            </button>
            <button
              class="home-new-button"
              type="button"
              :aria-label="t('home.newDocument')"
              data-testid="new-document-button"
              :title="t('home.newDocument')"
              @click="emit('newDocument')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M12 5v14M5 12h14" />
              </svg>
              {{ t('home.newDocument') }}
            </button>
          </div>
        </div>
      </Transition>
    </header>

    <p v-if="notice" class="home-notice" role="status">{{ notice }}</p>

    <div class="home-content">
      <section v-if="continueDocument" class="document-group" aria-labelledby="continue-title">
        <h2 id="continue-title" class="home-section-label">{{ t('home.continueWriting') }}</h2>
        <button
          class="continue-card"
          :class="{
            'is-selecting': selectionActive,
            'is-selected': selectionActive && isSelected(continueDocument.id),
          }"
          type="button"
          :data-doc-id="continueDocument.id"
          :aria-pressed="selectionActive ? isSelected(continueDocument.id) : undefined"
          @click="onDocumentClick(continueDocument.id)"
          @pointerdown="longPress.onPointerDown($event, continueDocument.id)"
          @pointermove="longPress.onPointerMove"
          @pointerup="longPress.onPointerEnd"
          @pointercancel="longPress.onPointerEnd"
          @contextmenu.prevent
        >
          <span
            v-if="selectionActive"
            class="document-check continue-check"
            :class="{ 'is-checked': isSelected(continueDocument.id) }"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
            </svg>
          </span>
          <span class="continue-card-title" dir="auto">{{ continueDocument.title }}</span>
          <span class="continue-card-meta">
            <bdi v-if="continueDocument.fileLabel" class="file-label">{{ continueDocument.fileLabel }}</bdi>
            {{ continueDocument.details }}
          </span>
        </button>
      </section>

      <section
        v-for="section in documentSections"
        :key="section.key"
        class="document-group"
        :aria-labelledby="`${section.key}-title`"
      >
        <h2 :id="`${section.key}-title`" class="home-section-label">{{ section.label }}</h2>
        <div class="document-list">
          <button
            v-for="document in section.items"
            :key="document.id"
            class="document-row"
            :class="{
              'is-selected': selectionActive && isSelected(document.id),
              'has-pin': section.pinned,
            }"
            type="button"
            :data-doc-id="document.id"
            :aria-pressed="selectionActive ? isSelected(document.id) : undefined"
            @click="onDocumentClick(document.id)"
            @pointerdown="longPress.onPointerDown($event, document.id)"
            @pointermove="longPress.onPointerMove"
            @pointerup="longPress.onPointerEnd"
            @pointercancel="longPress.onPointerEnd"
            @contextmenu.prevent
          >
            <span
              v-if="selectionActive"
              class="document-check"
              :class="{ 'is-checked': isSelected(document.id) }"
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
              </svg>
            </span>
            <span v-else class="document-glyph" aria-hidden="true">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M7 3h7l4 4v14H7z" />
                <path d="M14 3v5h5" />
                <path d="M9.5 12h5" />
                <path d="M9.5 16h5" />
              </svg>
            </span>
            <span class="document-text">
              <strong dir="auto">{{ document.title }}</strong>
              <bdi v-if="document.fileLabel" class="file-label">{{ document.fileLabel }}</bdi>
              <span>{{ document.details }}</span>
            </span>
            <span
              v-if="section.pinned"
              class="document-pin-mark"
              role="img"
              :aria-label="t('home.pinnedDocument')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M9 4h6l-.7 6 3.2 3v1.5H6.5V13l3.2-3z" />
                <path d="M12 14.5V20" />
              </svg>
            </span>
          </button>
        </div>
      </section>

      <button
        v-if="hiddenDocumentCount > 0"
        class="home-show-all"
        type="button"
        data-testid="home-show-all-button"
        @click="showAllDocuments"
      >
        {{ t('home.showAllDocuments', { count: hiddenDocumentCount }) }}
      </button>

      <!-- Always mounted so the polite live region exists before it is
           populated — screen readers ignore text born inside a fresh
           region. -->
      <p
        class="home-reveal-status"
        role="status"
        data-testid="home-reveal-status"
      >
        {{ revealedAnnouncement }}
      </p>

      <section
        v-if="!allDocuments.length && emptyState !== 'unavailable'"
        class="document-group"
        aria-labelledby="recent-title"
      >
        <div class="empty-recent">
          <span class="empty-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M7 3h7l4 4v14H7z" />
              <path d="M14 3v5h5" />
              <path d="M9.5 13h5" />
            </svg>
          </span>
          <h2 id="recent-title">{{ t(emptyState === 'hidden' ? 'home.hiddenTitle' : 'home.emptyTitle') }}</h2>
          <p>{{ t(emptyState === 'hidden' ? 'home.hiddenBody' : 'home.emptyBody') }}</p>
        </div>
      </section>
    </div>

    <Transition name="editor-sheet">
      <DocumentDeleteConfirmSheet
        v-if="deleteSheetOpen"
        :count="selectionCount"
        :draft-count="selectedDraftCount"
        :android-document-count="selectedFileCount"
        :removal-label="removalLabel"
        @cancel="emit('update:deleteSheetOpen', false)"
        @confirm="confirmDelete"
      />
    </Transition>

    <Transition name="editor-sheet">
      <DocumentRenameSheet
        v-if="renameSheetOpen && renameTarget"
        :initial-name="stripMarkdownExtension(renameFileName)"
        :file-name="renameTarget.kind === 'android-document' ? renameFileName : null"
        @cancel="emit('update:renameSheetOpen', false)"
        @rename="submitRename"
      />
    </Transition>
  </section>
</template>

<style scoped>
.home-top-default,
.home-actions {
  flex-wrap: wrap;
}

.home-top h1 {
  font-size: 1.4375rem;
  overflow-wrap: anywhere;
}

.home-actions {
  flex: 1 1 max-content;
  justify-content: flex-end;
  min-width: 0;
}

.home-actions button {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 7px;
  min-height: var(--touch-target);
  width: auto;
  height: auto;
  padding: 8px 16px;
  font-size: 0.875rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.home-actions svg {
  flex: none;
}

@media (max-width: 480px) {
  .home-actions {
    flex-basis: 100%;
  }

  .home-actions button {
    flex: 1 1 auto;
  }
}

.home-top.is-selecting {
  position: sticky;
  top: 0;
  z-index: 1;
  padding-block: calc(env(safe-area-inset-top, 0px) + 6px) 6px;
  background: var(--app-bg);
  border-bottom: var(--hairline) solid var(--separator);
}

.document-row,
.continue-card {
  scroll-margin-top: calc(env(safe-area-inset-top, 0px) + 58px);
}

.continue-card-title,
.document-text strong {
  font-size: var(--ui-title-size);
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.35;
}

.continue-card-title {
  font-size: 1.3125rem;
}

.home-section-label {
  font-size: var(--ui-status-size);
  color: var(--text-muted);
}

.home-notice,
.empty-recent,
.home-section-label {
  overflow-wrap: anywhere;
}

.empty-recent h2 {
  font-size: 1.125rem;
}

.empty-recent p,
.home-notice,
.home-show-all {
  font-size: 0.875rem;
}

.file-label {
  display: block;
  color: var(--text);
  font-size: 0.875rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.continue-card-meta .file-label {
  margin-bottom: 3px;
}

.continue-card-meta,
.document-text span {
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 0.8125rem;
  line-height: 1.45;
}
</style>
