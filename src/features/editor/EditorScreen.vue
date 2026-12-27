<script setup lang="ts">
import { onBeforeUnmount, watch, ref, computed, nextTick, type CSSProperties } from 'vue'
import AndroidExitPrompt from './components/AndroidExitPrompt.vue'
import { LINK_WRAPPER_SELECTOR } from './linkTargets'
import { handleSearchEnterKeydown } from './documentSearch'
import type { OutlineItem } from './documentOutline'
import EditorActionSheet from './components/EditorActionSheet.vue'
import OutlineSheet from './components/OutlineSheet.vue'
import LinkInsertSheet from './components/LinkInsertSheet.vue'
import TableInsertSheet from './components/TableInsertSheet.vue'
import LocalDraftExitPrompt from './components/LocalDraftExitPrompt.vue'
import IncomingOpenPrompt from './components/IncomingOpenPrompt.vue'
import MobileEditorToolbar from './components/MobileEditorToolbar.vue'
import MobileSelectionToolbar from './components/MobileSelectionToolbar.vue'
import LinkActionOverlay from './components/LinkActionOverlay.vue'
import ResumeCard from './components/ResumeCard.vue'
import EditorFailurePanel from './components/EditorFailurePanel.vue'
import type { SelectionToolbarCommandId } from './selectionToolbar'
import type { TableCommandId } from './tableCommands'
import type { SelectionToolbarRows } from './selectionToolbarSettings'
import type { MobileCommandId } from '../../lib/mobileCommands'
import {
  availableToolbarCommands,
  type MobileEditorToolbarPanel,
  type MobileToolbarCommandButton,
  type ToolbarSyntaxOptions,
} from '../../lib/mobileToolbarConfig'
import { useI18n } from '../../lib/i18n'
import type { AppBackButtonAction } from '../../lib/appExitDecisions'
import type { EditorWorkspace } from './editorWorkspace'

const props = defineProps<{
  documentTitle: string
  workspace: EditorWorkspace
  deliveryStatus: string
  backAction: AppBackButtonAction
  editorReady: boolean
  editorFailed: boolean
  recoveryReloadBlocked: boolean
  toolbarVisible: boolean
  toolbarExpanded: boolean
  toolbarPanel: MobileEditorToolbarPanel
  toolbarCompact: boolean
  toolbarCaretInTable: boolean
  quickToolbarCommands: readonly MobileToolbarCommandButton[]
  wordCount: number
  characterCount: number
  lineCount: number
  sharing: boolean
  exportingPdf: boolean
  savingToDevice: boolean
  savingCopy: boolean
  linkText: string
  linkUrl: string
  tableRows: number
  tableColumns: number
  exitMessage: string
  incomingOpenName: string
  textDirection: 'ltr' | 'rtl'
  editorStyleVars: CSSProperties
  canPasteSelection: boolean
  selectionCaretSession: boolean
  selectedImage?: HTMLElement | null
  selectionCustomCommands: readonly MobileToolbarCommandButton[]
  selectionCustomRows: SelectionToolbarRows
  linkOverlayEnabled: boolean
  toolbarSyntax: ToolbarSyntaxOptions
  searchOpen: boolean
  searchQuery: string
  searchMatchCount: number | null
  searchActiveIndex: number
  searchReplaceOpen: boolean
  searchReplaceValue: string
  searchCaseSensitive: boolean
  searchReplaceAllCount: number | null
  outlineItems: OutlineItem[]
  resumeCardVisible: boolean
  resumeCardText: string
  sourceText: string
  sourceEntryCaret: number
  /** False for setting-driven auto-entry: opening a document must not pop the keyboard. */
  sourceFocusOnEnter: boolean
}>()

const emit = defineEmits<{
  back: []
  'cancel-exit': []
  'retry-save': []
  'dismiss-delivery': []
  'cancel-pdf': []
  'retry-editor': []
  search: []
  'close-search': []
  'update:searchQuery': [value: string]
  'search-next': []
  'search-previous': []
  'toggle-search-replace': []
  'update:searchReplaceValue': [value: string]
  'toggle-search-case': []
  'search-replace-current': []
  'search-replace-all': []
  'open-outline': []
  'close-outline': []
  'select-outline-heading': [slug: string]
  'fold-outline': [slug: string | null, collapsed: boolean]
  'resume-activate': []
  'resume-dismiss': []
  'toggle-menu': []
  'close-menu': []
  share: []
  'export-pdf': []
  'save-to-device': []
  'save-copy': []
  'run-toolbar-command': [commandId: MobileCommandId, restoreRange: Range | null]
  'run-table-command': [commandId: TableCommandId]
  'run-selection-command': [commandId: SelectionToolbarCommandId, restoreRange: Range | null]
  'dismiss-selection': [caretRange: Range | null]
  'toggle-toolbar': []
  'set-toolbar-panel': [panel: MobileEditorToolbarPanel]
  'update:linkText': [value: string]
  'update:linkUrl': [value: string]
  'close-link-sheet': []
  'insert-link': []
  'update:tableRows': [value: number]
  'update:tableColumns': [value: number]
  'close-table-sheet': []
  'insert-table': []
  'save-draft-to-device': []
  'keep-local-draft': []
  'discard-local-draft': []
  'save-android-copy': []
  'keep-android-recovery': []
  'discard-android-changes': []
  'keep-incoming': []
  'discard-incoming': []
  'editor-host-change': [element: HTMLElement | null]
  'toggle-reading-mode': []
  'toggle-source-mode': [caret: { start: number, end: number } | null]
  'source-blur': []
  'composition-change': [active: boolean]
  'update:source-text': [value: string, caret: { start: number, end: number } | null]
}>()

const editorHost = ref<HTMLElement | null>(null)
// Muya replaces the inner host element during init (originContainer.replaceWith),
// so `editorHost` goes stale immediately. The shell stays in the document and
// is the stable containment root for selection checks.
const editorShell = ref<HTMLElement | null>(null)
const linkActions = ref<InstanceType<typeof LinkActionOverlay> | null>(null)
const { t } = useI18n()
const readingMode = computed(() => props.workspace.mode === 'reading')
const sourceModeActive = computed(() => props.workspace.mode === 'source')
const editorMenuOpen = computed(() => props.backAction === 'close-editor-menu')
const outlineOpen = computed(() => props.backAction === 'close-editor-outline')
const linkSheetOpen = computed(() => props.backAction === 'close-link-sheet')
const tableSheetOpen = computed(() => props.backAction === 'close-table-sheet')
const draftExitPromptOpen = computed(() => props.backAction === 'close-local-draft-exit-prompt')
const androidExitPromptOpen = computed(() => props.backAction === 'close-android-exit-prompt')
const incomingOpenPromptOpen = computed(() => props.backAction === 'close-incoming-open-prompt')
const deliveryNotice = computed(() => props.deliveryStatus === props.workspace.status ? '' : props.deliveryStatus)
// Only the final save after a pause belongs in the live region. Keep the
// visible text current and cancel any pending speech when editing resumes.
const announceStatus = ref(false)
watch(
  () => props.editorReady ? props.workspace.announcement : 'off',
  (announcement, _, onCleanup) => {
    announceStatus.value = announcement === 'now'
    if (announcement !== 'idle') return
    const timer = window.setTimeout(() => { announceStatus.value = true }, 2000)
    onCleanup(() => window.clearTimeout(timer))
  },
  { immediate: true },
)

const compactBar = window.matchMedia('(max-width: 359px)')
const compact = ref(compactBar.matches)
function syncCompactBar() {
  compact.value = compactBar.matches
}
compactBar.addEventListener('change', syncCompactBar)
onBeforeUnmount(() => compactBar.removeEventListener('change', syncCompactBar))

// Source code mode: the raw-Markdown textarea replacing the WYSIWYG surface.
const sourceTextarea = ref<HTMLTextAreaElement | null>(null)

function readSourceCaret(): { start: number, end: number } | null {
  const area = sourceTextarea.value
  if (!area) {
    return null
  }
  return { start: area.selectionStart, end: area.selectionEnd }
}

function onSourceInput(event: Event) {
  const area = event.target as HTMLTextAreaElement
  emit('update:source-text', area.value, {
    start: area.selectionStart,
    end: area.selectionEnd,
  })
}

function onToggleSourceMode() {
  // Entering: no textarea caret exists yet. Exiting: hand the current one up.
  emit('toggle-source-mode', sourceModeActive.value ? readSourceCaret() : null)
}

watch(
  sourceModeActive,
  active => {
    if (!active) {
      return
    }
    void nextTick(() => {
      const area = sourceTextarea.value
      if (!area) {
        return
      }
      if (props.sourceFocusOnEnter) {
        area.focus()
      }
      const offset = Math.min(props.sourceEntryCaret, area.value.length)
      area.setSelectionRange(offset, offset)
      // Bring the caret's line roughly into the upper third of the view —
      // textareas do not scroll to a programmatic selection on their own.
      const lineIndex = area.value.slice(0, offset).split('\n').length - 1
      const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 24
      area.scrollTop = Math.max(0, lineIndex * lineHeight - area.clientHeight / 3)
    })
  },
)

// Any sheet or prompt above the editor takes over the interaction surface,
// so the floating selection toolbar must stand down while one is open.
const visibleSelectionCommands = computed(() =>
  availableToolbarCommands(props.selectionCustomCommands, props.toolbarSyntax),
)
const visibleQuickCommands = computed(() =>
  availableToolbarCommands(props.quickToolbarCommands, props.toolbarSyntax),
)
const groupMenuOpen = ref(false)
const selectionToolbarSuspended = computed(
  () =>
    editorMenuOpen.value ||
    props.searchOpen ||
    outlineOpen.value ||
    linkSheetOpen.value ||
    tableSheetOpen.value ||
    draftExitPromptOpen.value ||
    androidExitPromptOpen.value ||
    incomingOpenPromptOpen.value,
)

function followReadingLink(element: Element) {
  linkActions.value?.followLink(element)
}

defineExpose({ followReadingLink })

// Capture before image selection replaces the link's DOM and consumes the click.
function followModifiedLink(event: MouseEvent) {
  if (
    !event.isTrusted || event.defaultPrevented || event.button !== 0 ||
    !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
    !props.editorReady || sourceModeActive.value || selectionToolbarSuspended.value ||
    !(event.target instanceof Element) || event.target.closest('.mu-image-icon-close')
  ) {
    return
  }
  const wrapper = event.target.closest<HTMLElement>(LINK_WRAPPER_SELECTOR)
  if (!wrapper || !editorShell.value?.contains(wrapper)) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  linkActions.value?.followLink(wrapper)
}

const linkInsertDispatching = ref(false)
const linkInsertSheet = ref<InstanceType<typeof LinkInsertSheet> | null>(null)
const linkSheetBackgroundAriaHidden = computed(() =>
  linkSheetOpen.value && !linkInsertDispatching.value ? 'true' : undefined,
)

async function dispatchLinkInsert() {
  const sheet = linkInsertSheet.value
  if (!sheet || linkInsertDispatching.value) {
    return
  }

  linkInsertDispatching.value = true
  try {
    // Keep the sheet and captured selection intact, but flush aria-hidden off
    // the editor before App temporarily focuses it for the insertion.
    await nextTick()
    if (sheet !== linkInsertSheet.value) return
    emit('insert-link')
    await nextTick()
  } finally {
    if (linkSheetOpen.value) {
      linkInsertSheet.value?.focusInitialInput()
    }
    linkInsertDispatching.value = false
  }
}

const searchInput = ref<HTMLInputElement | null>(null)
const outlineButton = ref<HTMLButtonElement | null>(null)
const menuButton = ref<HTMLButtonElement | null>(null)

// Restore accessibility focus to the Outline trigger after the sheet closes
// (any path: close button, scrim, Escape, Android Back, heading selection).
// DOM focus only — a button focus never reopens the soft keyboard and never
// touches Muya's cached editing selection.
watch(
  outlineOpen,
  (open, wasOpen) => {
    if (!open && wasOpen) {
      void nextTick(() => {
        const trigger = outlineButton.value ?? menuButton.value
        trigger?.focus({ preventScroll: true })
      })
    }
  },
)

// After an insert sheet closes, focus must not be left dangling on <body>.
// Only rescue a DANGLING focus: after an insert the editor takes the cursor
// and owns the focus — never steal it back to a button. The sheets leave
// through a Transition, so at this point the old controls can still hold
// focus inside the departing dialog; that counts as dangling.
function rescueFocusAfterSheetClose(sheetTestId: string) {
  void nextTick(() => {
    const active = document.activeElement
    const focusSettledElsewhere =
      active &&
      active !== document.body &&
      !active.closest(`[data-testid="${sheetTestId}"]`)
    if (focusSettledElsewhere) {
      return
    }
    editorShell.value
      ?.closest('.app-shell')
      ?.querySelector<HTMLElement>('[data-testid="toolbar-expand-button"]')
      ?.focus({ preventScroll: true })
  })
}

watch(
  tableSheetOpen,
  (open, wasOpen) => {
    if (!open && wasOpen) {
      rescueFocusAfterSheetClose('table-insert-sheet')
    }
  },
)

watch(
  linkSheetOpen,
  (open, wasOpen) => {
    if (!open && wasOpen) {
      rescueFocusAfterSheetClose('link-insert-sheet')
    }
  },
)

const searchCountText = computed(() => {
  // A finished replace-all reports its total in the count slot until the
  // next search action replaces it with live match feedback.
  if (props.searchReplaceAllCount !== null) {
    return t('editor.searchReplacedCount', { count: props.searchReplaceAllCount })
  }

  if (!props.searchQuery) {
    return ''
  }

  if (props.searchMatchCount === null) return '…'
  if (props.searchMatchCount === 0) {
    return t('editor.searchNoMatches')
  }

  return t('editor.searchMatchCount', {
    current: props.searchActiveIndex + 1,
    total: props.searchMatchCount,
  })
})

watch(
  () => props.searchOpen,
  open => {
    if (open) {
      void nextTick(() => {
        searchInput.value?.focus()
        searchInput.value?.select()
      })
    }
  },
)

const searchReplaceInput = ref<HTMLInputElement | null>(null)

// Expanding the replace row is a statement of intent, so the replace input
// takes the caret; collapsing hands it back to the find input.
watch(
  () => props.searchReplaceOpen,
  (open, wasOpen) => {
    if (open) {
      void nextTick(() => searchReplaceInput.value?.focus())
    } else if (wasOpen && props.searchOpen) {
      void nextTick(() => searchInput.value?.focus())
    }
  },
)

watch(editorHost, element => emit('editor-host-change', element), { immediate: true })

onBeforeUnmount(() => {
  emit('editor-host-change', null)
})
</script>

<template>
  <main class="app-shell">
    <header
      v-if="searchOpen"
      class="top-bar search-bar"
      data-testid="editor-search-bar"
      :aria-hidden="linkSheetBackgroundAriaHidden"
    >
      <button
        class="nav-button"
        type="button"
        :aria-label="t('editor.searchClose')"
        data-testid="search-close-button"
        @click="emit('close-search')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      <div class="search-field">
        <input
          ref="searchInput"
          class="search-input"
          type="search"
          data-testid="search-input"
          :value="searchQuery"
          :placeholder="t('editor.searchPlaceholder')"
          :aria-label="t('editor.searchPlaceholder')"
          enterkeyhint="search"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
          @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          @keydown.enter="handleSearchEnterKeydown($event, () => emit('search-next'))"
        >
        <span
          v-if="searchCountText"
          class="search-count"
          :class="{ 'search-count-empty': searchMatchCount === 0 }"
          data-testid="search-count"
          :aria-busy="searchMatchCount === null"
          aria-live="polite"
        >
          {{ searchCountText }}
        </span>
      </div>
      <div class="editor-actions">
        <button
          class="icon-button"
          type="button"
          :aria-label="t('editor.searchPrevious')"
          :disabled="!searchMatchCount"
          data-testid="search-previous-button"
          @click="emit('search-previous')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 14l6-6 6 6" />
          </svg>
        </button>
        <button
          class="icon-button"
          type="button"
          :aria-label="t('editor.searchNext')"
          :disabled="!searchMatchCount"
          data-testid="search-next-button"
          @click="emit('search-next')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 10l6 6 6-6" />
          </svg>
        </button>
        <button
          v-if="readingMode"
          class="search-case-toggle"
          type="button"
          :aria-label="t('editor.searchMatchCase')"
          :aria-pressed="searchCaseSensitive"
          data-testid="search-case-toggle"
          @click="emit('toggle-search-case')"
        >
          Aa
        </button>
        <button
          v-else
          class="icon-button search-replace-toggle"
          type="button"
          :aria-label="t('editor.searchReplaceToggle')"
          :aria-expanded="searchReplaceOpen"
          data-testid="search-replace-toggle"
          @click="emit('toggle-search-replace')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 7h13" />
            <path d="M13.5 3.5L17 7l-3.5 3.5" />
            <path d="M20 17H7" />
            <path d="M10.5 13.5L7 17l3.5 3.5" />
          </svg>
        </button>
      </div>
      <div
        v-if="!readingMode && searchReplaceOpen"
        class="search-replace-row"
        data-testid="search-replace-row"
      >
        <button
          class="search-case-toggle"
          type="button"
          :aria-label="t('editor.searchMatchCase')"
          :aria-pressed="searchCaseSensitive"
          data-testid="search-case-toggle"
          @click="emit('toggle-search-case')"
        >
          Aa
        </button>
        <div class="search-field">
          <input
            ref="searchReplaceInput"
            class="search-input"
            type="text"
            data-testid="search-replace-input"
            :value="searchReplaceValue"
            :placeholder="t('editor.searchReplacePlaceholder')"
            :aria-label="t('editor.searchReplacePlaceholder')"
            enterkeyhint="done"
            autocapitalize="off"
            autocomplete="off"
            spellcheck="false"
            @input="emit('update:searchReplaceValue', ($event.target as HTMLInputElement).value)"
            @keydown.enter="
              handleSearchEnterKeydown($event, () => emit('search-replace-current'))
            "
          >
        </div>
        <button
          class="search-replace-action"
          type="button"
          :disabled="!searchMatchCount || searchActiveIndex < 0"
          data-testid="search-replace-one-button"
          @click="emit('search-replace-current')"
        >
          {{ t('editor.searchReplaceOne') }}
        </button>
        <button
          class="search-replace-action"
          type="button"
          :disabled="!searchMatchCount"
          data-testid="search-replace-all-button"
          @click="emit('search-replace-all')"
        >
          {{ t('editor.searchReplaceAll') }}
        </button>
      </div>
    </header>
    <header
      v-else
      class="top-bar"
      :aria-hidden="linkSheetBackgroundAriaHidden"
    >
      <button
        class="nav-button"
        type="button"
        :aria-label="t('editor.back')"
        data-testid="back-button"
        @click="emit('back')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      <div class="document-heading">
        <h1 id="document-title">
          <span dir="auto">{{ documentTitle }}</span>
          <svg v-if="editorReady" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </h1>
        <button
          v-if="editorReady"
          type="button"
          data-testid="document-info-button"
          aria-haspopup="dialog"
          aria-labelledby="document-title"
          aria-describedby="document-meta"
          :aria-expanded="editorMenuOpen"
          @click="emit('toggle-menu')"
        />
        <div id="document-meta" class="document-meta" :class="{ 'wrap-status': workspace.wrapStatus }">
          <span :class="{ 'mode-label': readingMode || sourceModeActive }">
            {{ readingMode ? t('editor.workspace.reading') : sourceModeActive ? t('editor.workspace.source') : workspace.location }}
          </span>
          <p id="document-status">
            <span role="status">{{ announceStatus ? workspace.status : '' }}</span>
            <template v-if="!announceStatus">{{ workspace.status }}</template>
          </p>
        </div>
      </div>
      <div v-if="editorReady" class="editor-actions">
        <button
          v-if="readingMode || sourceModeActive"
          class="icon-button exit-mode-button"
          type="button"
          :aria-label="readingMode ? t('editor.actions.exitReadingMode') : t('editor.actions.exitSourceMode')"
          :data-testid="readingMode ? 'exit-reading-mode-button' : 'exit-source-mode-button'"
          @click="readingMode ? emit('toggle-reading-mode') : onToggleSourceMode()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="m4 16 11.7-11.7a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L8 20l-5 1zM14 6l4 4" />
          </svg>
        </button>
        <button
          v-if="!sourceModeActive"
          class="icon-button"
          type="button"
          :aria-label="t('editor.search')"
          :title="t('editor.search')"
          data-testid="search-open-button"
          @click="emit('search')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="11" cy="11" r="6" />
            <path d="M16 16l4.5 4.5" />
          </svg>
        </button>
        <button
          v-if="!sourceModeActive && !compact"
          ref="outlineButton"
          class="icon-button"
          type="button"
          :aria-label="t('editor.outline.title')"
          :title="t('editor.outline.title')"
          :aria-expanded="outlineOpen"
          data-testid="outline-open-button"
          @click="emit('open-outline')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="5" cy="6" r="1.4" fill="currentColor" stroke="none" />
            <path d="M9 6h10.5" />
            <circle cx="8.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
            <path d="M12.5 12h7" />
            <circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none" />
            <path d="M16 18h3.5" />
          </svg>
        </button>
        <button
          ref="menuButton"
          class="icon-button"
          type="button"
          aria-haspopup="dialog"
          :aria-label="t('editor.moreActions')"
          :aria-expanded="editorMenuOpen"
          data-testid="editor-menu-button"
          @click="emit('toggle-menu')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="5" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="12" cy="19" r="1.6" />
          </svg>
        </button>
      </div>
      <div
        v-if="editorReady && (workspace.protection || deliveryNotice)"
        class="workspace-notice"
        :class="{ 'save-issue': workspace.protection }"
      >
        <div>
          <div
            v-if="workspace.protection"
            id="save-protection"
            role="alert"
            aria-labelledby="document-status save-protection"
            data-testid="save-issue"
          >
            {{ workspace.protection }}
          </div>
          <div v-if="deliveryNotice" role="status">{{ deliveryNotice }}</div>
        </div>
        <template v-if="workspace.protection">
          <button
            v-if="workspace.saveAction === 'save-copy'"
            type="button"
            aria-describedby="save-protection"
            :disabled="savingCopy"
            @click="emit('save-copy')"
          >
            {{ t('editor.actions.saveCopy') }}
          </button>
          <button v-else-if="workspace.canKeep" type="button" @click="emit('retry-save')">
            {{ t('editor.failure.retry') }}
          </button>
          <button
            v-else-if="workspace.saveAction === 'save-to-device'"
            type="button"
            aria-describedby="save-protection"
            :disabled="savingToDevice"
            @click="emit('save-to-device')"
          >
            {{ t('editor.actions.saveToDevice') }}
          </button>
        </template>
        <button v-if="exportingPdf" type="button" @click="emit('cancel-pdf')">
          {{ t('editor.actions.cancelPdf') }}
        </button>
        <button v-else-if="deliveryNotice" type="button" :aria-label="t('editor.workspace.dismiss')" @click="emit('dismiss-delivery')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </div>
    </header>

    <section
      class="editor-pane"
      :aria-label="t('editor.markdownEditor')"
      :aria-hidden="linkSheetBackgroundAriaHidden"
      @compositionstart.capture="emit('composition-change', true)"
      @compositionend.capture="emit('composition-change', false)"
      @focusout="emit('composition-change', false)"
    >
      <div
        v-show="!sourceModeActive"
        ref="editorShell"
        class="editor-host-shell"
        tabindex="-1"
        :dir="textDirection"
        :style="editorStyleVars"
        :aria-busy="!editorReady"
        :data-testid="editorReady ? 'editor-host' : 'editor-loading-host'"
        @click.capture="followModifiedLink"
      >
        <div ref="editorHost" class="muya-host" />
      </div>

      <!-- Source code mode: a plain monospace textarea IS the document while
           active. Native IME/undo behavior for free; no syntax highlighting
           by design; colors ride the theme variables. -->
      <textarea
        v-if="sourceModeActive"
        ref="sourceTextarea"
        class="source-mode-editor"
        :value="sourceText"
        :dir="textDirection"
        :aria-label="t('editor.sourceMode.aria')"
        data-testid="source-mode-editor"
        autocapitalize="off"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        @input="onSourceInput"
        @blur="emit('source-blur')"
      />

      <!-- Non-modal offer: never blocks the editor, never scrolls on its own. -->
      <Transition name="resume-card">
        <ResumeCard
          v-if="resumeCardVisible && !sourceModeActive"
          :text="resumeCardText"
          @activate="emit('resume-activate')"
          @dismiss="emit('resume-dismiss')"
        />
      </Transition>

      <!-- Init failed after a transparent retry: a calm recovery surface over
           the empty host, never a silent dead editor. -->
      <EditorFailurePanel
        v-if="editorFailed"
        :protection="workspace.protection"
        :reload-blocked="recoveryReloadBlocked"
        @retry="emit('retry-editor')"
        @back="emit('back')"
      />
      <p v-else-if="!editorReady" class="editor-loading" role="status">{{ t('editor.workspace.loading') }}</p>
    </section>

    <MobileSelectionToolbar
      v-if="!sourceModeActive"
      :aria-hidden="linkSheetBackgroundAriaHidden"
      :editor-ready="editorReady"
      :suspended="selectionToolbarSuspended || groupMenuOpen"
      :host="editorShell"
      :can-paste="canPasteSelection"
      :caret-session="selectionCaretSession"
      :selected-image="selectedImage"
      :custom-commands="visibleSelectionCommands"
      :custom-rows="selectionCustomRows"
      @run-command="
        (commandId, restoreRange) => emit('run-selection-command', commandId, restoreRange)
      "
      @run-custom-command="
        (commandId, restoreRange) => emit('run-toolbar-command', commandId, restoreRange)
      "
      @dismiss-selection="caretRange => emit('dismiss-selection', caretRange)"
    />

    <LinkActionOverlay
      v-if="!sourceModeActive"
      ref="linkActions"
      :key="readingMode ? 'reading' : 'editing'"
      :aria-hidden="linkSheetBackgroundAriaHidden"
      :editor-ready="editorReady"
      :suspended="selectionToolbarSuspended || groupMenuOpen"
      :caret-session="selectionCaretSession"
      :host="editorShell"
      :enabled="linkOverlayEnabled && !selectedImage && !readingMode"
    />

    <MobileEditorToolbar
      v-if="toolbarVisible && editorReady && workspace.mode === 'editing'"
      :aria-hidden="linkSheetBackgroundAriaHidden"
      :expanded="toolbarExpanded"
      :active-panel="toolbarPanel"
      :editor-ready="editorReady"
      :host="editorShell"
      :compact="toolbarCompact"
      :quick-commands="visibleQuickCommands"
      :toolbar-syntax="toolbarSyntax"
      :word-count="wordCount"
      :character-count="characterCount"
      :line-count="lineCount"
      :caret-in-table="toolbarCaretInTable"
      @run-command="(commandId, restoreRange) => emit('run-toolbar-command', commandId, restoreRange)"
      @run-table-command="commandId => emit('run-table-command', commandId)"
      @toggle-expanded="emit('toggle-toolbar')"
      @set-panel="panel => emit('set-toolbar-panel', panel)"
      @group-menu-change="groupMenuOpen = $event"
    />

    <Transition name="editor-sheet">
      <EditorActionSheet
        v-if="editorMenuOpen"
        :document-title="documentTitle"
        :workspace="workspace"
        :compact="compact"
        :sharing="sharing"
        :exporting-pdf="exportingPdf"
        :saving-to-device="savingToDevice"
        :saving-copy="savingCopy"
        @close="emit('close-menu')"
        @open-outline="emit('open-outline')"
        @toggle-reading-mode="emit('toggle-reading-mode')"
        @toggle-source-mode="onToggleSourceMode"
        @share="emit('share')"
        @export-pdf="emit('export-pdf')"
        @save-to-device="emit('save-to-device')"
        @save-copy="emit('save-copy')"
      />
    </Transition>

    <Transition name="editor-sheet">
      <OutlineSheet
        v-if="outlineOpen"
        :items="outlineItems"
        @close="emit('close-outline')"
        @select="slug => emit('select-outline-heading', slug)"
        @fold="(slug, collapsed) => emit('fold-outline', slug, collapsed)"
      />
    </Transition>

    <Transition name="editor-sheet">
      <LinkInsertSheet
        v-if="linkSheetOpen"
        ref="linkInsertSheet"
        :text="linkText"
        :url="linkUrl"
        @update:text="value => emit('update:linkText', value)"
        @update:url="value => emit('update:linkUrl', value)"
        @cancel="emit('close-link-sheet')"
        @insert="dispatchLinkInsert"
      />
    </Transition>

    <Transition name="editor-sheet">
      <TableInsertSheet
        v-if="tableSheetOpen"
        :rows="tableRows"
        :columns="tableColumns"
        @update:rows="value => emit('update:tableRows', value)"
        @update:columns="value => emit('update:tableColumns', value)"
        @cancel="emit('close-table-sheet')"
        @insert="emit('insert-table')"
      />
    </Transition>

    <Transition name="editor-sheet">
      <LocalDraftExitPrompt
        v-if="draftExitPromptOpen"
        :can-save-to-device="workspace.saveAction === 'save-to-device'"
        :can-keep-draft="workspace.canKeep"
        :protection="workspace.protection"
        :message="exitMessage"
        :saving="savingToDevice"
        @cancel="emit('cancel-exit')"
        @save-to-device="emit('save-draft-to-device')"
        @keep="emit('keep-local-draft')"
        @discard="emit('discard-local-draft')"
      />
    </Transition>

    <Transition name="editor-sheet">
      <AndroidExitPrompt
        v-if="androidExitPromptOpen"
        :message="exitMessage"
        :protection="workspace.protection"
        :can-save-copy="workspace.saveAction === 'save-copy'"
        :can-keep-recovery="workspace.canKeep"
        :saving="savingCopy"
        @cancel="emit('cancel-exit')"
        @save-copy="emit('save-android-copy')"
        @keep-recovery="emit('keep-android-recovery')"
        @discard="emit('discard-android-changes')"
      />
    </Transition>

    <Transition name="editor-sheet">
      <IncomingOpenPrompt
        v-if="incomingOpenPromptOpen"
        :incoming-name="incomingOpenName"
        @keep="emit('keep-incoming')"
        @discard="emit('discard-incoming')"
      />
    </Transition>
  </main>
</template>
