<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { IHeadingFoldState, IPreviewDiagramPayload } from '@muyajs/core'
import { App } from '@capacitor/app'
import HomeScreen from './features/home/HomeScreen.vue'
import EditorScreen from './features/editor/EditorScreen.vue'
import MediaViewer from './features/editor/components/MediaViewer.vue'
import { findPreviewOriginal, type EditorMedia } from './features/editor/mediaViewer'
import {
  configureAndroidMarkdownSettings,
  exportAndroidMarkdownPdf,
  getAndroidDocumentUserMessage,
  isAndroidDocumentAccessAvailable,
  renameAndroidMarkdownDocument,
  shareAndroidMarkdownDocument,
  shareAndroidMarkdownDocuments,
  type OpenedAndroidDocument,
} from './lib/androidDocuments'
import { useDocumentLocations } from './features/open-locations/useDocumentLocations'
import { createDocumentSession, saveBeforeLeaving, type DocumentOpenRequest } from './features/document-session/documentSession'
import { isCloudSourceUri } from './lib/cloudDocumentUris'
import {
  adoptCloudDocument,
  readRoutedMarkdownDocument,
  writeRoutedMarkdownDocument,
} from './features/cloud-documents/cloudDocumentBridge'
import OpenLocationsScreen from './features/open-locations/OpenLocationsScreen.vue'
import CloudBrowserScreen from './features/open-locations/CloudBrowserScreen.vue'
import CloudNameSheet from './features/open-locations/CloudNameSheet.vue'
import LocalImageAccessPrompt from './features/editor/components/LocalImageAccessPrompt.vue'
import {
  ensureAndroidImageResolver,
  formatImportedImageStorageBytes,
  getAndroidImageUserMessage,
  isAndroidImageImportAvailable,
  pickAndroidImageDocument,
  prepareAndroidDocumentImages,
  shouldOfferAndroidDocumentImageAccess,
  type ImportedAndroidImageCleanupResult,
} from './lib/androidImages'
import { requestAndroidDocumentImageFolderGrant } from './lib/androidDocuments'
import {
  installAppLifecycleListeners as installAppLifecycleListenerHandles,
  type AppLifecycleListeners,
} from './lib/appLifecycleListeners'
import {
  createIncomingDocumentOrchestration,
} from './features/android-documents/incomingDocumentOrchestration'
import {
  isAndroidSelectionControlAvailable,
  readAndroidClipboardText,
} from './lib/androidSelection'
import { createDocumentOutline, OUTLINE_TARGET_INSET, waitForViewportSettle } from './features/editor/documentOutline'
import { createDocumentSearch } from './features/editor/documentSearch'
import {
  resolveTableContext,
  runTableCommand,
  type TableCommandId,
} from './features/editor/tableCommands'
import { createSelectionToolbarLongPress } from './features/editor/selectionToolbarLongPress'
import type { SelectionToolbarCommandId } from './features/editor/selectionToolbar'
import { createCaretFollow } from './features/editor/caretFollow'
import { createResumePosition } from './features/editor/resumePosition'
import {
  canonicalizeMarkdownForResume,
  pruneStoredResumePositions,
  readStoredResumePosition,
  sha256Hex,
  removeStoredResumePosition,
  writeStoredResumePosition,
} from './lib/resumePositions'
import { createEditorSelectionLifecycle } from './features/editor/selectionLifecycle'
import { createEditorSession, normalizeEditorMarkdown } from './features/editor/editorSession'
import {
  consumeEditorRecoveryHandoff,
  persistEditorRecoveryHandoff,
} from './features/editor/editorRecoveryHandoff'
import { capturePdfRenderer } from './features/editor/pdfExportHtml'
import {
  getAppBackButtonAction,
  getShowHomeAfterAndroidSaveAction,
  getShowHomeAfterLocalDraftSaveAction,
  getShowHomeDocumentSaveAction,
  type AppScreen,
} from './lib/appExitDecisions'
import { isAndroidRecoveryDraftId } from './features/android-documents/androidRecoveryDrafts'
import { rememberAndroidRecentDocument } from './features/android-documents/androidRecentDocuments'
import { getImageSharingSettings } from './features/android-documents/imageSharingSettings'
import {
  ImportedImageCleanupBlockedError,
  cleanupUnusedImportedImages,
  readCloudMarkdownForImageScan,
} from './features/android-documents/importedImageMaintenance'
import { createDocumentGrantSync, hasPendingDocumentRecovery } from './features/android-documents/documentGrantMaintenance'
import {
  protectImportedImagesInAndroidDocument,
  registerImportedImageCopy,
} from './features/android-documents/importedImageRegistry'
import { createUntitledDocument } from './lib/documentState'
import {
  createDocumentStateFromLocalDraft,
} from './features/document-session/documentSessionState'
import {
  getDocumentSettings,
  getSortedRecentDocumentRecords,
} from './features/document-session/documentSettings'
import { createAutosaveScheduler } from './features/document-session/autosaveScheduler'
import { createCurrentDocumentPersistence, isSaved, type FileSaveIssue } from './features/document-session/currentDocumentPersistence'
import { getEditorWorkspace } from './features/editor/editorWorkspace'
import { createDocumentDelivery } from './features/document-session/documentDelivery'
import { createDraftCommitQueue } from './features/local-drafts/draftCommitQueue'
import { sameRevision, type DocumentSnapshot } from './features/document-session/documentSnapshot'
import {
  createAndroidDocumentOpenResult,
} from './features/android-documents/androidDocumentOpenWorkflow'
import {
  createAndroidImageInsertStart,
  createLinkInsertSheetWorkflow,
  createTableInsertSheetWorkflow,
  insertAndroidImageWorkflow,
  insertLinkFromSheetWorkflow,
  insertTableFromSheetWorkflow,
  normalizeToolbarSelectionText,
  runEditorToolbarCommandWorkflow,
  scheduleEditorToolbarSync,
} from './features/editor/editorToolbarWorkflow'
import {
  getEditorToolbarSettings,
} from './features/editor/editorToolbarSettings'
import { getSelectionToolbarSettings } from './features/editor/selectionToolbarSettings'
import { useEditorToolbar } from './features/editor/useEditorToolbar'
import { insertTextAtRestoredSelection } from './features/editor/editorInlineInsert'
import {
  applyMuyaAppearanceSettings,
  applyMuyaEditingSettings,
  applyMuyaEditorLocale,
  createMuyaEditor,
  destroyMuyaEditor,
  getDiagramThemeOptions,
} from './features/editor/editorRuntime'
import type { LocalDraftRecord } from './lib/localDrafts'
import {
  readStoredAndroidRecentDocumentIndex,
  readStoredPinnedDocumentIndex,
  restoreStoredLocalDrafts,
  writeStoredAndroidRecentDocuments,
  writeStoredLocalDrafts,
  writeStoredPinnedDocuments,
} from './lib/documentStorage'
import {
  areAllDocumentsPinned,
  getPinnedDocumentIds,
  prunePinnedDocuments,
  type PinnedDocumentRecord,
} from './lib/pinnedDocuments'
import {
  createLogger,
  exportNativeLogs,
  getNativeLogInfo,
  isNativeLoggerAvailable,
} from './lib/logger'
import {
  isSelectionDependentMobileCommand,
  type MobileCommandId,
  type MobileEditorCommandTarget,
} from './lib/mobileCommands'
import { DEFAULT_HOME_TAB, HOME_TABS, type HomeTab } from './features/home/homeNavigation'
import {
  partitionHomeDocumentItems,
  toHomeDocumentItem,
  type HomeDocumentText,
} from './features/home/homeDocuments'
import { useDocumentSelection } from './features/home/useDocumentSelection'
import { createHomeDocumentActions } from './features/home/homeDocumentActions'
import {
  DEFAULT_SETTINGS_PAGE,
  SETTINGS_PAGES,
  type SettingsPage,
} from './features/settings/settingsNavigation'
import { useSettingsState } from './features/settings/settingsState'
import {
  getAppearanceTextSettings,
  getAppearanceThemeSettings,
  getEditorStyleVars,
} from './features/settings/appearanceSettings'
import { getAdvancedDiagnostics } from './features/settings/advancedDiagnostics'
import {
  applyCjkBoldCompensation,
  shouldCompensateCjkBold,
} from './features/editor/cjkBoldCompensation'
import {
  applyAppTheme,
  getSystemPrefersDark,
  isDarkAppTheme,
  resolveAppTheme,
  watchSystemColorScheme,
} from './features/settings/themeRuntime'
import { applySystemBarsForTheme } from './lib/systemBars'
import { getEditingSettings } from './features/settings/editingSettings'
import {
  getAdvancedSettings,
  getAndroidMarkdownSettings,
  getMarkdownSaveSettings,
  type AdvancedMaintenanceActionId,
} from './features/settings/advancedSettings'
import { createMuyaMobileEditorCommandTarget } from './lib/muyaMobileAdapter'
import {
  createSourceModeController,
  type SourceModeController,
} from './features/editor/sourceMode'
import { AUTO_APP_LOCALE, translateKnownText, useI18n } from './lib/i18n'
import {
  createRecentDocumentFromLocalDraft,
  normalizeRecentDocuments,
  RECENT_DOCUMENT_PAGE_SIZE,
  toRecentDocumentListItems,
  type RecentDocumentRecord,
} from './lib/recentDocuments'

const TRANSIENT_ANDROID_DOCUMENT_MESSAGE =
  'Saved to device. Kept local draft because Android did not grant long-term access.'
const TRANSIENT_ANDROID_DOCUMENT_WITHOUT_DRAFT_MESSAGE =
  'Saved to device. Reopen it from Android to keep editing later.'
const OPEN_WITH_TEMPORARY_ACCESS_MESSAGE =
  'Opened with temporary Android access. Save a copy to keep editing later.'
const SHARE_TEMPORARY_ACCESS_MESSAGE =
  'Opened from Android share with temporary access. Save a copy to keep editing later.'
const RENAME_TEMPORARY_ACCESS_MESSAGE =
  'Renamed, but Android only kept temporary access. Reopen it from Android to add it back to Recents.'
const SHARED_TEXT_IMPORTED_MESSAGE = 'Imported shared text as a local draft.'
const INCOMING_FILE_IMPORTED_MESSAGE = 'Imported this file as a local draft.'
const ANDROID_EXIT_RECOVERY_MESSAGE = 'Unsaved changes were kept as a recovery draft.'
const ANDROID_EXIT_DISCARD_MESSAGE = 'Unsaved changes were discarded.'
const documentState = ref(createUntitledDocument())
const localDrafts = ref<LocalDraftRecord[]>([])
const draftsReady = ref(false)
let draftReadFailed = false
let recentIndexComplete = false
let pinIndexComplete = false
const documentIndexFailed = ref(false)
const androidRecentDocuments = ref<RecentDocumentRecord[]>([])
const pinnedDocuments = ref<PinnedDocumentRecord[]>([])
const homeSelection = useDocumentSelection()
const homeDeleteSheetOpen = ref(false)
const homeRenameSheetOpen = ref(false)
const homeSelectionMenuOpen = ref(false)
const currentAndroidDocumentCanWrite = ref(false)
const status = ref('Ready')
const deliveryStatus = ref('')
const saveAsStatus = ref('')
const fileSaveIssue = shallowRef<FileSaveIssue | null>(null)
const recoveryReloadBlocked = ref(false)
const homeNotice = ref<string | null>(null)
const currentScreen = ref<AppScreen>('home')
const editorScreen = ref<InstanceType<typeof EditorScreen> | null>(null)
const homeTab = ref<HomeTab>(DEFAULT_HOME_TAB)
const settingsPage = ref<SettingsPage>(DEFAULT_SETTINGS_PAGE)
const draftExitPromptOpen = ref(false)
const androidExitPromptOpen = ref(false)
const incomingOpenPromptOpen = ref(false)
const incomingOpenName = ref('')
// Android grants the app the Markdown document alone, so a relative image path
// such as `images/cover.png` stays unreadable until the user also grants the
// folder holding it. This prompt asks for that grant before the document
// renders, so its images appear on first paint.
const localImagePromptOpen = ref(false)
const localImagePromptFolder = ref<string | null>(null)
const localImagePromptCount = ref(0)
let resolveLocalImagePrompt: ((allow: boolean) => void) | null = null
// The deferred replacement to run if the user discards the current document
// after preservation was blocked; cleared whenever the prompt resolves.
let pendingIncomingOpenProceed: (() => Promise<void>) | null = null
const promptLocalDraftSaveOnExit = ref(false)
const savingLocalDraftToAndroid = ref(false)
const savingAndroidDocumentCopy = ref(false)
const sharingCurrentDocument = ref(false)
const exportingPdfDocument = ref(false)
const {
  editorMenuOpen,
  editorToolbarExpanded,
  editorToolbarPanel,
  caretInTable: editorCaretInTable,
  setCaretInTable: setEditorCaretInTable,
  linkSheetOpen,
  linkText,
  linkUrl,
  tableSheetOpen,
  tableRows,
  tableColumns,
  importingAndroidImage,
  applyEditorToolbarSettings,
  toggleEditorMenu,
  closeEditorMenu,
  toggleEditorToolbar,
  setEditorToolbarPanel,
  closeEditorToolbar,
  openLinkSheet: openEditorLinkSheet,
  closeLinkSheet: resetEditorLinkSheet,
  openTableSheet: openEditorTableSheet,
  closeTableSheet: resetEditorTableSheet,
} = useEditorToolbar()
const { locale, setLocalePreference, t } = useI18n()
const { getValue, clearSettings } = useSettingsState()
const appearanceTextSettings = computed(() => getAppearanceTextSettings(getValue))
const appearanceThemeSettings = computed(() => getAppearanceThemeSettings(getValue))
const systemPrefersDark = ref(getSystemPrefersDark())
const resolvedAppTheme = computed(() =>
  resolveAppTheme(appearanceThemeSettings.value, systemPrefersDark.value),
)
const editingSettings = computed(() => getEditingSettings(getValue))
const toolbarSettings = computed(() => getEditorToolbarSettings(getValue))
const selectionToolbarSettings = computed(() => getSelectionToolbarSettings(getValue))
const documentSettings = computed(() => getDocumentSettings(getValue))
const imageSharingSettings = computed(() => getImageSharingSettings(getValue))
const advancedSettings = computed(() => getAdvancedSettings(getValue))
const androidMarkdownSettings = computed(() => getAndroidMarkdownSettings(advancedSettings.value))
const androidInputDiagnosticsEnabled = computed(
  () => advancedSettings.value.selectionInputDiagnostics,
)
const detectedDocumentEncoding = computed(() =>
  documentState.value.autosaveTarget === 'android-document'
    ? documentState.value.encoding
    : undefined,
)
const markdownSaveSettings = computed(() =>
  getMarkdownSaveSettings(advancedSettings.value, detectedDocumentEncoding.value),
)
const editorStyleVars = computed(() => getEditorStyleVars(appearanceTextSettings.value))
const displayStatus = computed(() => translateKnownText(status.value))
const displayHomeNotice = computed(() => {
  if (homeNotice.value) return translateKnownText(homeNotice.value)
  if (draftReadFailed) return t('app.notice.draftLoadFailed')
  return documentIndexFailed.value ? t('app.notice.documentIndexFailed') : null
})
const homeDocumentText = computed<HomeDocumentText>(() => ({
  localDraftSource: t('home.source.localDraft'),
  recoveryCopy: t('home.source.recoveryCopy'),
  readOnly: t('app.status.readOnly'),
  markdownDocumentSource: t('home.source.markdownDocument'),
  detailsSeparator: t('home.detailsSeparator'),
  formatWordCount: count =>
    t(count === 1 ? 'home.wordCount.one' : 'home.wordCount.other', { count }),
}))

let lastContentLogAt = 0
let appLifecycleListeners: AppLifecycleListeners | null = null
let pendingLinkInsertEditor: ReturnType<typeof captureInsertTarget> = null
let pendingTableInsertEditor: ReturnType<typeof captureInsertTarget> = null
let startupActionTimer: number | null = null
let systemColorSchemeCleanup: (() => void) | null = null

const appLog = createLogger('app')
const editorLog = createLogger('editor')
const draftLog = createLogger('draft')
const androidDocumentLog = createLogger('android-document')
const loggingLog = createLogger('logging')

watch(appearanceTextSettings, settings => {
  applyMuyaAppearanceSettings(getEditor(), settings)
})

// Runs synchronously during setup so the stored theme lands before first paint.
watch(resolvedAppTheme, theme => applyAppTheme(theme), { immediate: true })

watch(
  systemPrefersDark,
  dark => {
    void applySystemBarsForTheme(dark)
  },
  { immediate: true },
)

watch(editingSettings, (settings, previousSettings) => {
  applyMuyaEditingSettings(getEditor(), settings, previousSettings)
})

watch(
  toolbarSettings,
  settings => {
    applyEditorToolbarSettings(settings)
    if (settings.displayMode === 'hidden') {
      closeEditorToolbar()
    }
  },
  { immediate: true },
)

watch(documentSettings, (settings, previousSettings) => {
  applyDocumentSettingsChange(settings, previousSettings)
})

watch(
  androidMarkdownSettings,
  settings => {
    if (!isAndroidDocumentAccessAvailable()) {
      return
    }

    configureAndroidMarkdownSettings(settings).catch(error => {
      androidDocumentLog.warn('Android Markdown settings update failed', error)
    })
  },
  { immediate: true },
)

watch(androidInputDiagnosticsEnabled, enabled => {
  if (!editorReady.value) {
    return
  }

  if (enabled) {
    installEditorInputDiagnostics()
  } else {
    uninstallEditorInputDiagnostics()
  }
})

watch(locale, nextLocale => {
  void applyMuyaEditorLocale(getEditor(), nextLocale, editorLog)
})

const lineCount = computed(() => documentState.value.stats.lines)
const characterCount = computed(() => documentState.value.stats.characters)
const wordCount = computed(() => documentState.value.stats.words)
const documentTitle = computed(() => documentState.value.title)
// The Untitled-N placeholder is canonical everywhere: it is a draft's stable
// identity, so it stays byte-for-byte the same in the header, the recent list,
// rename, share, and export — it is never localized to a per-locale form.
const displayDocumentTitle = computed(() => documentTitle.value)
const recentDocumentRecords = computed(() =>
  normalizeRecentDocuments([
    ...localDrafts.value
      .filter(draft => shouldShowLocalDraftRecord(draft.id))
      .map(createRecentDocumentFromLocalDraft),
    ...androidRecentDocuments.value,
  ]),
)
// The home's "show all" expansion (#151): the resting view keeps the quiet
// recency cap, the expanded view reads the COMPLETE collection. Ephemeral —
// never persisted, so paging can never modify the durable stores.
//
// The projection is layered to keep the heavy work off the resting path:
// list-item STATISTICS (full-Markdown scans per draft) are materialized
// only for the records the current state actually renders. The records
// level is cheaper but not free — local-draft records derive their title
// from the draft's Markdown — so it must only evaluate while something
// actually renders it: the selection watcher below unsubscribes when no
// selection is active, and everything else reading this chain is mounted
// only on the home screen.
const pinnedDocumentIds = computed(() => getPinnedDocumentIds(pinnedDocuments.value))
const homeListExpanded = ref(false)
const visibleRecentRecords = computed(() => {
  const records = recentDocumentRecords.value
  const visible = homeListExpanded.value ? records : records.filter(
    (record, index) => index < RECENT_DOCUMENT_PAGE_SIZE || pinnedDocumentIds.value.has(record.id),
  )
  return getSortedRecentDocumentRecords(visible, documentSettings.value)
})
const documentItems = computed(() => toRecentDocumentListItems(visibleRecentRecords.value))
const hiddenHomeDocumentCount = computed(
  () => recentDocumentRecords.value.length - visibleRecentRecords.value.length,
)
const homeOriginals = computed(() => {
  const byUri = new Map<string, RecentDocumentRecord>()
  for (const file of androidRecentDocuments.value) {
    if (file.sourceUri) byUri.set(file.sourceUri, file)
  }
  return byUri
})
const homeDocumentSections = computed(() =>
  partitionHomeDocumentItems(
    documentItems.value.map(item =>
      toHomeDocumentItem(item, homeDocumentText.value, locale.value, homeOriginals.value),
    ),
    pinnedDocumentIds.value,
  ),
)
const allSelectedDocumentsPinned = computed(() =>
  areAllDocumentsPinned(pinnedDocuments.value, [...homeSelection.selectedIds.value]),
)

// Documents can leave the list while selected (e.g. an autosave drops an
// emptied draft); the selection must not keep counting them. The source
// getter short-circuits BEFORE touching the records projection when no
// selection is active: a watcher must evaluate its source on every
// dependency change (a guard inside the callback cannot prevent that),
// so an unconditional source would pull the whole projection — including
// per-draft title derivation over full Markdown bodies — hot on every
// autosave even while the home screen is not rendered. With the
// short-circuit, Vue's dynamic dependency tracking drops the projection
// subscription entirely while selection is inactive.
watch(
  () => (homeSelection.isActive.value ? visibleRecentRecords.value : null),
  records => {
    if (records) {
      homeSelection.retain(records.map(record => record.id))
    }
  },
)

watch(homeSelection.isActive, active => {
  if (!active) {
    homeSelectionMenuOpen.value = false
    homeDeleteSheetOpen.value = false
    homeRenameSheetOpen.value = false
  }
})

function getAndroidEditorStatus() {
  if (documentState.value.autosaveState === 'save-failed') {
    return 'Save failed'
  }

  if (!currentAndroidDocumentCanWrite.value) {
    return 'Read only'
  }

  if (documentState.value.autosaveState === 'saving') {
    return 'Saving'
  }

  if (isSaveScheduled()) return 'Waiting to save'
  return documentState.value.isDirty ? 'Edited' : 'Saved'
}

function getLocalDraftStatus() {
  const draft = documentState.value
  if (draft.autosaveState === 'save-failed') return 'Autosave failed'
  if (draft.autosaveState === 'saving') return 'Autosaving locally'
  if (isSaveScheduled()) return 'Waiting to save'
  if (draft.isDirty) return 'Edited'
  return getCommittedDrafts()?.some(record => record.id === draft.id && record.markdown === draft.markdown)
    ? 'Autosaved locally' : 'Ready'
}

function isLocalDraftDocument() {
  return documentState.value.autosaveTarget === 'local-draft'
}

function shouldShowLocalDraftRecord(id: string) {
  return isAndroidRecoveryDraftId(id)
    ? documentSettings.value.recoveryDrafts
    : documentSettings.value.localDrafts
}

function canPersistLocalDrafts() {
  return !draftReadFailed && documentSettings.value.localDrafts
}

function canPersistAndroidRecoveryDrafts() {
  return !draftReadFailed && documentSettings.value.recoveryDrafts
}

const {
  isSaveScheduled,
  canRunIdleLocalDraftAutosave,
  canRunIdleAndroidDocumentAutosave,
  scheduleDraftSave,
  clearDraftSaveTimer,
  scheduleAndroidDocumentSave,
  clearAndroidDocumentSaveTimer,
  applyDocumentSettingsChange,
} = createAutosaveScheduler({
  documentSettings,
  documentState,
  // Deferred lookup: the editor session below owns the editor instance, and
  // its own options reference this scheduler's timer handles.
  isEditingActive: () => Boolean(getEditor()) && currentScreen.value === 'editor',
  canPersistLocalDrafts,
  // Deferred lookups: the persistence factory below provides these, and its
  // own options reference this scheduler's timer handles.
  saveDraft: () => saveDraft(),
  saveAndroidDocument: () => saveAndroidDocument(),
})

// Source code mode controller (assigned right after the editor session; the
// session's markdown-override option dereferences it lazily per snapshot).
let sourceModeController: SourceModeController | null = null

// Deferred lookup: the editor session below owns the editor instance; the
// follow handler only dereferences it per selection-change event.
const caretFollow = createCaretFollow({
  getEditor: () => getEditor(),
  logger: editorLog,
})

const {
  editorReady,
  editorFailed,
  selectedImage,
  retryEditor,
  setEditorElement,
  getEditorElement,
  getEditor,
  hasEditor,
  captureEditorSnapshot,
  getEditorMarkdownSnapshot,
  syncDocumentFromEditor,
  openEditor: openEditorSessionDocument,
  destroyEditor,
  installEditorInputDiagnostics,
  uninstallEditorInputDiagnostics,
  describeEditorInputState,
} = createEditorSession({
  currentScreen,
  documentState,
  status,
  locale,
  appearanceTextSettings,
  editingSettings,
  androidInputDiagnosticsEnabled,
  createMuyaEditor: options => createMuyaEditor({
    ...options,
    appTheme: resolvedAppTheme.value,
    onReadingLink: element => editorScreen.value?.followReadingLink(element),
  }),
  destroyMuyaEditor,
  syncMarkdown: nextStatus => syncMarkdown(nextStatus),
  getMarkdownOverride: () => sourceModeController?.activeText() ?? null,
  onEditorSelectionChange: (...args: unknown[]) => {
    caretFollow.onEditorSelectionChange(...args)
    refreshEditorTableCaretState()
  },
  onEditorFocus: () => {
    if (readingMode.value) return
    status.value =
      documentState.value.autosaveTarget === 'android-document' &&
      !currentAndroidDocumentCanWrite.value
        ? 'Read only'
        : 'Editing'
    editorLog.debug('editor focused')
  },
  onEditorBlur,
  ensureAndroidImageResolver,
  getClipboardText: () =>
    isAndroidSelectionControlAvailable() ? readAndroidClipboardText : undefined,
  // Deferred lookups: the selection lifecycle below is created after this
  // session, and its own options reference the session's editor accessors.
  setEditorSelectionMenuSuppression: (suppressed, reason) =>
    setEditorSelectionMenuSuppression(suppressed, reason),
  installNativeSelectionTapListener: () => installNativeSelectionTapListener(),
  uninstallNativeSelectionTapListener: () => uninstallNativeSelectionTapListener(),
  clearDraftSaveTimer,
  clearAndroidDocumentSaveTimer,
  closeEditorToolbar,
  logger: editorLog,
})

// Source code mode (#180): a plain textarea replaces the WYSIWYG surface.
// While active the session's markdown override makes the textarea the
// document for every consumer (autosave, share, export, lifecycle flushes);
// entry/exit compose the engine's audited replaceContent/getCursorOffset/
// setCursorByOffset hand-off, and edits drive the same syncMarkdown pipeline
// WYSIWYG changes do.
sourceModeController = createSourceModeController({
  getEditor: () => getEditor(),
  getMarkdownSnapshot: flushPending => getEditorMarkdownSnapshot(flushPending),
  onDocumentEdited: () => syncMarkdown('Edited'),
  logger: editorLog,
})
const sourceMode = sourceModeController
const sourceModeActive = sourceMode.active
const sourceModeText = sourceMode.text
const sourceModeEntryCaret = sourceMode.entryCaretOffset
// Menu-driven entry focuses the textarea (the user asked for the mode);
// setting-driven auto-entry keeps the keyboard closed like the WYSIWYG surface.
const sourceModeFocusOnEnter = ref(true)
const readingMode = ref(false)
const pendingComposition = ref(false)
const workspace = computed(() => getEditorWorkspace({
  mode: sourceModeActive.value ? 'source' : readingMode.value ? 'reading' : 'editing',
  document: documentState.value,
  pendingComposition: pendingComposition.value,
  status: status.value,
  fileIssue: fileSaveIssue.value,
  canWriteOriginal: currentAndroidDocumentCanWrite.value,
  canKeepDraft: canPersistLocalDrafts(),
  canKeepRecovery: canPersistAndroidRecoveryDrafts(),
  canDeliver: canShareCurrentDocument(),
}))
// A confirmed recovery only protects the exact contents sent to storage.
watch([() => documentState.value.markdown, () => documentState.value.sourceUri], () => {
  fileSaveIssue.value = null
  saveAsStatus.value = ''
  if (!exportingPdfDocument.value) deliveryStatus.value = ''
}, { flush: 'sync' })
const viewerMedia = shallowRef<EditorMedia | null>(null)

function openMediaViewer(media: EditorMedia) {
  if (currentScreen.value !== 'editor' || sourceModeActive.value || incomingOpenPromptOpen.value) return
  closeEditorSearch({ restoreCursor: false })
  closeEditorOutline()
  closeEditorToolbar()
  endSelectionCaretSession('media preview')
  if (document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) {
    dismissEditorKeyboard()
  }
  viewerMedia.value = media
}

function onEditorBlur() {
  // Focusing a link in reading mode must not move it between press and release.
  if (readingMode.value) return
  status.value = documentState.value.autosaveTarget === 'android-document'
    ? getAndroidEditorStatus() : getLocalDraftStatus()
  editorLog.debug('editor blurred')
  if (documentSettings.value.autoSave && documentState.value.isDirty) {
    void flushCurrentDocument('editor blur')
  }
}

function toggleReadingMode() {
  const editor = getEditor()
  if (!editorReady.value || !editor || sourceModeActive.value) return

  closeEditorMenu()
  closeEditorSearch({ restoreCursor: false })
  closeEditorOutline()
  closeEditorToolbar()
  endSelectionCaretSession('reading mode changed')
  dismissEditorKeyboard()
  editor.setReadOnly(!editor.isReadOnly)
  readingMode.value = editor.isReadOnly
  if (readingMode.value && isSaveScheduled()) void flushCurrentDocument('enter reading mode')
}

function enterSourceMode(options: { focus: boolean } = { focus: true }) {
  if (!editorReady.value || sourceModeActive.value || readingMode.value) {
    return
  }

  // Capture while Muya still owns both the visible layout and the Markdown.
  void persistResumePosition('entering source mode')
  standDownResume('entering source mode')

  // The mode owns the whole editing surface: panels that act on the muya
  // tree stand down first.
  closeEditorMenu()
  closeEditorSearch({ restoreCursor: false })
  closeEditorOutline()
  closeEditorToolbar()
  endSelectionCaretSession('entering source mode')
  sourceModeFocusOnEnter.value = options.focus
  sourceMode.enter()
}

function exitSourceMode(caret: { start: number, end: number } | null) {
  closeEditorMenu()
  sourceMode.exit(caret)
  if (sourceModeActive.value) {
    status.value = 'Editor failed'
  }
}

function toggleSourceModeFromScreen(caret: { start: number, end: number } | null) {
  if (sourceModeActive.value) {
    exitSourceMode(caret)
  } else {
    enterSourceMode()
  }
}

const {
  searchOpen: editorSearchOpen,
  searchQuery: editorSearchQuery,
  matchCount: editorSearchMatchCount,
  activeMatchIndex: editorSearchActiveIndex,
  replaceOpen: editorSearchReplaceOpen,
  replaceValue: editorSearchReplaceValue,
  caseSensitive: editorSearchCaseSensitive,
  replaceAllCount: editorSearchReplaceAllCount,
  openSearch: openEditorSearchBar,
  closeSearch: closeEditorSearch,
  setQuery: setEditorSearchQuery,
  findNext: findNextEditorSearchMatch,
  findPrevious: findPreviousEditorSearchMatch,
  toggleReplaceOpen: toggleEditorSearchReplace,
  setReplaceValue: setEditorSearchReplaceValue,
  toggleCaseSensitive: toggleEditorSearchCase,
  replaceCurrent: replaceCurrentEditorSearchMatch,
  replaceAll: replaceAllEditorSearchMatches,
  refreshAfterEdit: refreshEditorSearchAfterEdit,
  resetForNewDocument: resetEditorSearchForNewDocument,
} = createDocumentSearch({
  getEditor,
  scrollActiveMatchIntoView: scrollActiveSearchMatchIntoView,
  logger: editorLog,
})

function scrollActiveSearchMatchIntoView() {
  getEditor()?.domNode.querySelector('.mu-highlight')?.scrollIntoView({ block: 'center' })
}

const {
  outlineOpen: editorOutlineOpen,
  outlineItems: editorOutlineItems,
  openOutline: openEditorOutlineSheet,
  closeOutline: closeEditorOutline,
  selectHeading: selectEditorOutlineHeading,
  setCollapsed: setEditorOutlineCollapsed,
  resetForNewDocument: resetEditorOutlineForNewDocument,
} = createDocumentOutline({
  getEditor,
  dismissKeyboard: dismissEditorKeyboard,
  settleViewport: () => waitForViewportSettle(),
  scrollToHeading: scrollEditorToHeading,
  logger: editorLog,
})

// Blur only editor-owned focus: the soft keyboard retracts while Muya's
// cached internal selection (used by focus()/search restore) stays intact.
function dismissEditorKeyboard() {
  const active = document.activeElement
  if (active instanceof HTMLElement && getEditor()?.domNode.contains(active)) {
    active.blur()
  }
}

// Scroll the real editor scroll container (.editor-host-shell wraps Muya's
// root) so the heading sits near the top with context, clear of app chrome.
function scrollEditorToHeading(heading: Element) {
  const editorRoot = getEditor()?.domNode
  const container = editorRoot?.parentElement
  if (!editorRoot || !container) {
    return
  }

  getEditor()?.revealElement(heading)
  const headingTop =
    heading.getBoundingClientRect().top - container.getBoundingClientRect().top
  container.scrollTo({ top: container.scrollTop + headingTop - OUTLINE_TARGET_INSET })
}

// Stable identity for resume positions. Android documents key by source URI
// (survives renames of drafts they never had); local drafts key by draft id.
// An Android document without a persisted URI has no stable identity and is
// not tracked.
function getResumeDocumentKey() {
  const state = documentState.value
  if (state.autosaveTarget === 'android-document') {
    return state.sourceUri ? `android-document:${state.sourceUri}` : null
  }

  return `local-draft:${state.id}`
}

const {
  resumeCardVisible,
  resumeCardText,
  startForOpenedDocument: startResumeForOpenedDocument,
  activateResume: activateEditorResume,
  dismissCard: dismissResumeCard,
  standDown: standDownResume,
  notifyDocumentEdited: notifyResumeDocumentEdited,
  persistNow: persistResumePosition,
  resetForNewDocument: resetResumeForNewDocument,
} = createResumePosition({
  getEditor,
  isEditorReady: () => editorReady.value,
  getDocumentKey: getResumeDocumentKey,
  // Source mode owns a different surface: its text cannot be paired with
  // Muya's hidden, potentially stale DOM. Content autosave keeps its override.
  getMarkdown: () =>
    (hasEditor() && !sourceModeActive.value ? getEditorMarkdownSnapshot(true) : null),
  readPosition: readStoredResumePosition,
  writePosition: writeStoredResumePosition,
  removePosition: removeStoredResumePosition,
  logger: editorLog,
})

// Whether the clipboard currently holds pasteable text. Read through the
// native bridge on Android; on the web the Clipboard API may refuse to be
// inspected (permissions) — offering Paste then beats silently losing it.
async function queryClipboardHasText() {
  if (isAndroidSelectionControlAvailable()) {
    return (await readAndroidClipboardText()).length > 0
  }

  if (!navigator.clipboard?.readText) {
    return false
  }

  try {
    return (await navigator.clipboard.readText()).length > 0
  } catch {
    return true
  }
}

const {
  caretSessionActive: selectionCaretSessionActive,
  clipboardHasText: selectionClipboardHasText,
  enterFromContextRequest: enterSelectionToolbarContext,
  notifyCommandRun: notifySelectionToolbarCommandRun,
  notifyDocumentEdited: notifySelectionToolbarDocumentEdited,
  endCaretSession: endSelectionCaretSession,
  attachWebFallbacks: attachSelectionToolbarWebFallbacks,
  resetForNewDocument: resetSelectionToolbarLongPress,
} = createSelectionToolbarLongPress({
  isEditorReady: () => editorReady.value,
  getEditorHost: () => getEditor()?.domNode ?? null,
  canActivate: () =>
    currentScreen.value === 'editor' &&
    !editorMenuOpen.value &&
    !editorSearchOpen.value &&
    !editorOutlineOpen.value &&
    !linkSheetOpen.value &&
    !tableSheetOpen.value &&
    !draftExitPromptOpen.value &&
    !androidExitPromptOpen.value,
  queryClipboardHasText,
  logger: editorLog,
})

// The suppressed native floating ActionMode started: refresh the clipboard
// state and open a caret session when the long-press placed a caret.
function handleSelectionContextRequest() {
  void enterSelectionToolbarContext('native action mode')
}

function dismissSelectionToolbar(caret: Range | null) {
  if (!caret) {
    endSelectionCaretSession('keyboard dismissal')
    if (selectedImage.value) getEditor()?.editor.selection.clearImage()
  }
  finishSelectionToolbarOutsideTap(caret)
}

async function runEditorSelectionCommand(
  commandId: SelectionToolbarCommandId,
  restoreRange: Range | null,
) {
  const editor = getEditor()
  await runSelectionToolbarCommand(commandId, restoreRange)
  if (editor === getEditor()) notifySelectionToolbarCommandRun()
}

function openEditorOutline() {
  if (!hasEditor()) {
    return
  }

  closeEditorMenu()
  closeEditorToolbar()
  // Defensive: search owns the top bar while open, but never let both
  // overlays coexist. No cursor restore — that would reopen the keyboard.
  closeEditorSearch({ restoreCursor: false })
  standDownResume('outline opened')
  endSelectionCaretSession('outline opened')
  void openEditorOutlineSheet()
  appLog.info('editor outline opened')
}

// Editor surfaces are mutually exclusive with the outline, including its
// PENDING open (viewport settling): every entry point that can open the
// menu, the expanded toolbar, or the link sheet during that window must
// cancel the outline request first, exactly like openEditorSearch does.
function toggleEditorMenuExclusive() {
  closeEditorOutline()
  standDownResume('menu opened')
  endSelectionCaretSession('menu opened')
  toggleEditorMenu()
}

function toggleEditorToolbarExclusive() {
  closeEditorOutline()
  standDownResume('toolbar expanded')
  toggleEditorToolbar()
}

// One small view snapshot per folded document for this app session. The
// outgoing editor can outlive its documentState, so keep its original key.
const documentFolds = new Map<string, {
  state: IHeadingFoldState[]
  digest: Promise<string | null>
}>()
let foldDocumentKey: string | null = null

function rememberDocumentFolds() {
  const key = foldDocumentKey
  foldDocumentKey = null
  const editor = getEditor()
  if (!key || !editor || editor.editor.scrollPage?.mounting) return
  if (!editor.domNode.querySelector('.mu-folded')) {
    documentFolds.delete(key)
    return
  }
  editor.flush()
  documentFolds.set(key, {
    state: editor.getHeadingFoldState(),
    digest: sha256Hex(canonicalizeMarkdownForResume(editor.getMarkdown())),
  })
}

function restoreDocumentFolds() {
  const editor = getEditor()
  const key = getResumeDocumentKey()
  foldDocumentKey = key
  const snapshot = key && documentFolds.get(key)
  if (!key || !snapshot || !editor) return

  const restore = async () => {
    if (editor !== getEditor() || key !== foldDocumentKey) return
    editor.flush()
    const revision = editor.editor.jsonState.revision
    const digest = await sha256Hex(canonicalizeMarkdownForResume(editor.getMarkdown()))
    const savedDigest = await snapshot.digest
    if (editor !== getEditor() || key !== foldDocumentKey || documentFolds.get(key) !== snapshot) return
    editor.flush()
    if (!digest || digest !== savedDigest || editor.editor.jsonState.revision !== revision) {
      documentFolds.delete(key)
      return
    }
    // A search or a new fold made while hashing takes precedence over the saved view.
    if (!editorSearchOpen.value && !editor.domNode.querySelector('.mu-folded'))
      editor.setHeadingFoldState(snapshot.state)
  }
  // Never synchronously mount a long document just to restore the view.
  if (editor.editor.scrollPage?.mounting) editor.once('muya-mount-complete', restore)
  else void restore()
}

const documentSession = createDocumentSession({
  documentState,
  currentAndroidDocumentCanWrite,
  promptLocalDraftSaveOnExit,
  homeNotice,
  status,
  editorReady,
  rememberAndroidDocument,
  resetWorkspace,
  openEditor: async (markdown: string, focus?: boolean) => {
    // documentState already points at the incoming document, so this is the one
    // place every open path passes through: resolve (and, when missing, ask for)
    // access to the folder beside the document BEFORE it renders, so relative
    // image paths show on first paint instead of after a reopen.
    await ensureLocalImageAccess(markdown, documentState.value.sourceUri ?? null)
    await openEditorSessionDocument(markdown, focus)
  },
  onEditorReady: restoreWorkspace,
})

// A navigation away and back in the same tick also abandons a page's read.
// The editor's internal host remount is part of the same active session.
watch([currentScreen, homeTab, settingsPage, homeSelection.isActive], () => {
  if (!documentSession.id) documentSession.invalidate()
}, { flush: 'sync' })

function resetWorkspace() {
  cancelCurrentPdfExport()
  pendingComposition.value = false
  recoveryReloadBlocked.value = false
  fileSaveIssue.value = null
  setSaveAsStatus('')
  rememberDocumentFolds()
  void persistResumePosition('document replaced')
  resetResumeForNewDocument()
  resetSelectionToolbarLongPress()
  resetEditorSearchForNewDocument()
  resetEditorOutlineForNewDocument()
  closeEditorMenu()
  closeEditorToolbar()
  closeLinkSheet()
  closeTableSheet()
  draftExitPromptOpen.value = false
  androidExitPromptOpen.value = false
  importingAndroidImage.value = false
  sharingCurrentDocument.value = false
  readingMode.value = false
  viewerMedia.value = null
  sourceMode.reset()
  adoptCloudDocument(null)
}

function restoreWorkspace() {
  restoreDocumentFolds()
  void startResumeForOpenedDocument()
  // Long-press entry: Android uses the native suppressed-ActionMode signal;
  // web dev/e2e fall back to in-page contextmenu + selection watching.
  if (!isAndroidSelectionControlAvailable()) {
    attachSelectionToolbarWebFallbacks()
  }
}

// The recovery panel's Retry drives the session-level retry, which reopens the
// SAME document and so must not repeat the destructive "new document is opening"
// resets. Resume position tracking once the retry succeeds.
async function retryEditorFromRecovery() {
  recoveryReloadBlocked.value = false
  const session = documentSession.id
  const statusAfterRecovery =
    status.value === 'Editor failed'
      ? documentState.value.autosaveTarget === 'android-document'
        ? getAndroidEditorStatus()
        : 'Ready'
      : status.value
  await retryEditor()
  if (session !== documentSession.id || incomingOpenPromptOpen.value) return
  if (editorReady.value) {
    status.value = statusAfterRecovery
    restoreWorkspace()
    return
  }
  // The in-app retry could not recover in this page — e.g. a rejected Muya
  // dynamic import, which the WebView caches per-specifier and refuses to
  // re-resolve. Only a full reload gets a fresh module registry. But a temporary
  // Open With / shared session can lack a Recents entry and a saved draft,
  // so persist the live document as a one-shot
  // handoff FIRST and reopen it after boot — the reload must never drop the
  // only in-memory copy.
  const handoffPersisted = persistEditorRecoveryHandoff({
    documentState: documentState.value,
    status: statusAfterRecovery,
    currentAndroidDocumentCanWrite: currentAndroidDocumentCanWrite.value,
    promptLocalDraftSaveOnExit: promptLocalDraftSaveOnExit.value,
  })
  if (!handoffPersisted) {
    recoveryReloadBlocked.value = true
    appLog.warn('editor recovery reload canceled because the handoff could not be persisted')
    return
  }
  window.location.reload()
}

function getTransientAndroidSaveMessage(keptDraft: boolean) {
  return keptDraft
    ? TRANSIENT_ANDROID_DOCUMENT_MESSAGE
    : TRANSIENT_ANDROID_DOCUMENT_WITHOUT_DRAFT_MESSAGE
}

function hasDraftContent() {
  return documentState.value.markdown.length > 0
}

function shouldPromptLocalDraftSaveToDevice() {
  if (draftReadFailed && isLocalDraftDocument() && documentState.value.isDirty) return true
  return promptLocalDraftSaveOnExit.value && isLocalDraftDocument() && hasDraftContent()
}

function canSaveAndroidDocumentCopy() {
  return documentState.value.autosaveTarget === 'android-document' && isAndroidDocumentAccessAvailable()
}

function canShareCurrentDocument() {
  return isAndroidDocumentAccessAvailable()
}

function shouldPromptAndroidExitAfterSaveFailure() {
  return (
    documentState.value.autosaveTarget === 'android-document' &&
    documentState.value.isDirty &&
    (documentState.value.autosaveState === 'save-failed' || !currentAndroidDocumentCanWrite.value)
  )
}

// Only a save attempt can update an exit prompt. A late share, PDF or
// clipboard result can still be shown in the workspace after dismissal.
function setSaveAsStatus(message: string) {
  saveAsStatus.value = message
  if (message || !exportingPdfDocument.value) deliveryStatus.value = message
}

function getExitPromptMessage() {
  if (isLocalDraftDocument() || saveAsStatus.value) return translateKnownText(saveAsStatus.value)
  if (status.value === 'Autosave failed') return t('app.status.autosaveFailed')
  if (!currentAndroidDocumentCanWrite.value) {
    return canPersistAndroidRecoveryDrafts() ? t('editor.exit.androidReadOnlyMessage') : t('android.message.readOnly')
  }

  if (isCloudSourceUri(documentState.value.sourceUri) && documentState.value.autosaveState === 'save-failed') {
    return workspace.value.reason || displayStatus.value
  }

  return workspace.value.reason || t('editor.exit.androidSaveFailedMessage')
}

function syncMarkdown(nextStatus: unknown = 'Edited') {
  if (!hasEditor()) {
    return
  }

  const resolvedStatus = typeof nextStatus === 'string' ? nextStatus : 'Edited'
  const markDirty = resolvedStatus === 'Edited'
  syncDocumentFromEditor(markDirty)
  if (markDirty) {
    // Content edits invalidate match offsets; re-run the open query so the
    // highlights and the match counter stay truthful.
    refreshEditorSearchAfterEdit()
    // Edits also invalidate the resume offer and any in-flight re-pinning,
    // and end a long-press caret session (typing owns the caret now).
    notifyResumeDocumentEdited()
    notifySelectionToolbarDocumentEdited()
  }
  if (markDirty && documentState.value.autosaveTarget === 'android-document') {
    if (
      canRunIdleAndroidDocumentAutosave()
      && (currentAndroidDocumentCanWrite.value || canPersistAndroidRecoveryDrafts())
    ) {
      scheduleAndroidDocumentSave()
    }
    status.value = getAndroidEditorStatus()
  } else if (markDirty) {
    if (canRunIdleLocalDraftAutosave()) scheduleDraftSave()
    status.value = getLocalDraftStatus()
  } else {
    status.value = resolvedStatus
  }
  logContentSnapshot(resolvedStatus)
}

function getEditorCommandTarget(): MobileEditorCommandTarget | null {
  const activeEditor = getEditor()
  if (!activeEditor) {
    return null
  }

  return createMuyaMobileEditorCommandTarget(activeEditor)
}

const {
  captureEditorSelection,
  restoreEditorSelectionRange,
  restoreEditorInsertionCaret,
  finishSelectionToolbarOutsideTap,
  runSelectionToolbarCommand,
  setEditorSelectionMenuSuppression,
  installNativeSelectionTapListener,
  uninstallNativeSelectionTapListener,
} = createEditorSelectionLifecycle({
  currentScreen,
  editorReady,
  androidInputDiagnosticsEnabled,
  getEditor,
  getEditorElement,
  describeEditorInputState,
  onSelectionContextRequest: handleSelectionContextRequest,
  onCopyResult: written => {
    deliveryStatus.value = t(written ? 'editor.link.copied' : 'editor.workspace.copyFailed')
  },
  logger: editorLog,
})
// A warm intent can replace the editor, and an IME may finish a pending
// edit while the sheet is open. In either case the old range is obsolete.
function captureInsertTarget(range: Range | null) {
  const editor = getEditor()
  if (!editor) return null
  editor.flush()
  return { editor, range, revision: editor.editor.jsonState.revision }
}

function currentInsertTarget(target: ReturnType<typeof captureInsertTarget>) {
  if (!target || !editorReady.value || target.editor !== getEditor() ||
    target.editor.isReadOnly || sourceModeActive.value || currentScreen.value !== 'editor') {
    return null
  }

  const { editor, range, revision } = target
  editor.flush()
  if (editor.editor.jsonState.revision !== revision ||
    (range && !editor.domNode.contains(range.commonAncestorContainer))) {
    return null
  }
  return target
}

function openLinkSheet(restoreRange: Range | null = null) {
  const editorPresent = hasEditor()
  const capturedRange =
    editorReady.value && editorPresent
      ? restoreRange?.cloneRange() ?? captureEditorSelection()
      : null
  const nextLinkSheet = createLinkInsertSheetWorkflow({
    editorReady: editorReady.value,
    hasEditor: editorPresent,
    selectedText: capturedRange?.toString() ?? '',
  })
  if (nextLinkSheet.kind !== 'open') {
    return
  }

  // Same policy as the outline and table sheets: never stack on the search
  // overlay; no cursor restore — that would reopen the keyboard.
  closeEditorSearch({ restoreCursor: false })
  pendingLinkInsertEditor = captureInsertTarget(capturedRange)
  closeEditorOutline()
  standDownResume('link sheet opened')
  endSelectionCaretSession('link sheet opened')
  openEditorLinkSheet({
    text: nextLinkSheet.linkText,
    url: nextLinkSheet.linkUrl,
  })
}

function closeLinkSheet() {
  resetEditorLinkSheet()
  pendingLinkInsertEditor = null
}

function insertLinkFromSheet() {
  const target = currentInsertTarget(pendingLinkInsertEditor)
  if (!target || !linkSheetOpen.value) {
    editorLog.warn('mobile link insert dropped: the document changed under the sheet')
    closeLinkSheet()
    return
  }

  const beforeMarkdown = target.editor.getMarkdown() ?? ''
  const result = insertLinkFromSheetWorkflow({
    hasEditor: hasEditor(),
    linkText: linkText.value,
    linkUrl: linkUrl.value,
    beforeMarkdown,
    insertMarkdown: markdown => {
      // Muya.focus() re-renders the block and can move a live Range to offset zero.
      // Restoring a native range already focuses its editable in the WebView.
      if (!target.range) target.editor.focus()
      return insertTextAtRestoredSelection(markdown, target.range)
    },
    logger: editorLog,
  })

  if (result.kind !== 'inserted') {
    return
  }

  closeLinkSheet()
  syncAfterToolbarCommand(result.beforeMarkdown)
}

function openTableSheet(restoreRange: Range | null = null) {
  const nextTableSheet = createTableInsertSheetWorkflow({
    editorReady: editorReady.value,
    hasEditor: hasEditor(),
  })
  if (nextTableSheet.kind !== 'open') {
    return
  }

  // Same policy as the outline: never let the sheet stack on the search
  // overlay; no cursor restore — that would reopen the keyboard.
  closeEditorSearch({ restoreCursor: false })
  pendingTableInsertEditor = captureInsertTarget(restoreRange?.cloneRange() ?? captureEditorSelection())
  closeEditorOutline()
  standDownResume('table sheet opened')
  endSelectionCaretSession('table sheet opened')
  openEditorTableSheet({
    rows: nextTableSheet.rows,
    columns: nextTableSheet.columns,
  })
}

function closeTableSheet() {
  resetEditorTableSheet()
  pendingTableInsertEditor = null
}

function insertTableFromSheet() {
  const target = currentInsertTarget(pendingTableInsertEditor)
  if (!target || !tableSheetOpen.value) {
    editorLog.warn('mobile table insert dropped: the document changed under the sheet')
    closeTableSheet()
    return
  }

  const result = insertTableFromSheetWorkflow({
    hasEditor: hasEditor(),
    rows: tableRows.value,
    columns: tableColumns.value,
    beforeMarkdown: target.editor.getMarkdown() ?? '',
    restoreInsertionPoint: () => restoreEditorInsertionCaret(target.editor, target.range),
    createTable: dimensions => target.editor.createTable(dimensions),
    logger: editorLog,
  })

  if (result.kind !== 'inserted') {
    return
  }

  closeTableSheet()
  syncAfterToolbarCommand(result.beforeMarkdown)
  // The engine seats the caret in the fresh table without emitting a
  // selection change, so enter the table toolbar state explicitly —
  // shaping the just-created table is the most likely next action.
  refreshEditorTableCaretState()
}

async function insertImageFromAndroidPicker(restoreRange: Range | null = null) {
  const startResult = createAndroidImageInsertStart({
    editorReady: editorReady.value,
    hasEditor: hasEditor(),
    importing: importingAndroidImage.value,
    isAvailable: isAndroidImageImportAvailable(),
    unavailableStatus: getAndroidImageUserMessage({ code: 'UNAVAILABLE' }),
    logger: editorLog,
  })
  if (startResult.kind === 'not-ready') {
    return
  }

  if (startResult.kind === 'unavailable') {
    status.value = startResult.status
    return
  }

  const activeEditor = getEditor()
  if (!activeEditor) {
    return
  }

  activeEditor.flush()
  const beforeMarkdown = activeEditor.getMarkdown()
  const revision = activeEditor.editor.jsonState.revision
  const documentId = documentState.value.id
  const ownsTarget = () =>
    currentScreen.value === 'editor' && getEditor() === activeEditor && !activeEditor.isReadOnly &&
    documentState.value.id === documentId
  const protectImportedImageFromCleanup = Boolean(documentState.value.sourceUri)
  const imageRange = restoreRange?.cloneRange() ?? captureEditorSelection()
  const selectedText = normalizeToolbarSelectionText(imageRange?.toString() ?? '')
  closeEditorMenu()
  closeEditorToolbar()
  importingAndroidImage.value = true
  status.value = startResult.status

  try {
    const result = await insertAndroidImageWorkflow({
      selectedText,
      ensureAndroidImageResolver,
      pickAndroidImageDocument: async () => {
        if (!ownsTarget()) return { canceled: true }
        const image = await pickAndroidImageDocument({
          copyImage: imageSharingSettings.value.imageCopyImages,
        })
        if (
          !image.canceled
          && !registerImportedImageCopy(image.markdownSrc, protectImportedImageFromCleanup)
        ) {
          editorLog.warn('imported image registry could not be updated')
        }
        return image
      },
      insertMarkdown: markdown => {
        if (!ownsTarget()) return false
        activeEditor.flush()
        if (activeEditor.editor.jsonState.revision !== revision) return false
        activeEditor.focus()
        return insertTextAtRestoredSelection(markdown, imageRange)
      },
      getAndroidImageUserMessage,
      logger: editorLog,
    })
    if (!ownsTarget()) return
    status.value = result.status
    if (result.kind === 'inserted') {
      syncAfterToolbarCommand(beforeMarkdown)
    }
  } finally {
    if (activeEditor === getEditor()) importingAndroidImage.value = false
  }
}

function syncAfterToolbarCommand(beforeMarkdown: string) {
  const editor = getEditor()
  scheduleEditorToolbarSync({
    beforeMarkdown,
    requestFrame: callback => window.requestAnimationFrame(callback),
    getMarkdown: () => editor && editor === getEditor() ? editor.getMarkdown() : null,
    normalizeMarkdown: normalizeEditorMarkdown,
    onEdited: () => syncMarkdown('Edited'),
    onUnchanged: () => syncDocumentFromEditor(documentState.value.isDirty),
  })
}

// The contextual table panel follows the caret (issue #144): Muya's
// selection-change drives entry/exit, and the editor going away always
// counts as an exit so the panel snapshot is restored for the next session.
function refreshEditorTableCaretState() {
  setEditorCaretInTable(
    editorReady.value && resolveTableContext(getEditor()) !== null,
  )
}

watch([resolvedAppTheme, editorReady], ([theme, ready]) => {
  if (ready) getEditor()?.setOptions(getDiagramThemeOptions(theme))
})

watch(editorReady, ready => {
  if (!ready) {
    setEditorCaretInTable(false)
    readingMode.value = false
    viewerMedia.value = null
    // The mode never survives an editor teardown/remount; the document
    // state was already synced from the textarea on every input.
    sourceMode.reset()
    return
  }

  const editor = getEditor()
  editor?.on('preview-diagram', payload => {
    const diagram = payload as IPreviewDiagramPayload
    const image = diagram.preview.querySelector('svg, img')
    if (getEditor() !== editor || !editor.domNode.contains(diagram.preview) || !image) return
    const source = image instanceof HTMLImageElement ? image.src : image
    if (source instanceof SVGSVGElement || typeof source === 'string') {
      openMediaViewer({ source, diagram, label: diagram.label || t('editor.viewer.diagram') })
    }
  })
  editor?.on('preview-image', payload => {
    const { data, label, originalSrc } = payload as { data: string; label?: string; originalSrc?: string }
    if (getEditor() !== editor || !editor.isReadOnly || !data) return
    const original = findPreviewOriginal(data, originalSrc, imageSharingSettings.value)
    openMediaViewer({ source: data, label: label || t('toolbar.command.image'), original })
  })

  if (currentScreen.value === 'editor' && editingSettings.value.sourceCodeModeEnabled) {
    // The wired half of #149: the stored setting now opens documents in
    // source code mode. No keyboard pop on open.
    enterSourceMode({ focus: false })
  }
})

function runEditorTableCommand(commandId: TableCommandId) {
  if (!editorReady.value || readingMode.value) {
    return
  }

  runTableCommand(getEditor(), commandId)
  // Deleting the row/column/table that held the caret can move it out of
  // any table; recompute synchronously instead of waiting for the next
  // selection-change tick.
  refreshEditorTableCaretState()
}

function runEditorToolbarCommand(commandId: MobileCommandId, restoreRange: Range | null = null) {
  if (readingMode.value || sourceModeActive.value || linkSheetOpen.value || tableSheetOpen.value) return
  const activeEditor = editorReady.value ? getEditor() : null
  if (restoreRange && (!activeEditor || !activeEditor.domNode.contains(restoreRange.commonAncestorContainer))) return
  const commandRange =
    activeEditor && isSelectionDependentMobileCommand(commandId)
      ? restoreRange?.cloneRange() ?? captureEditorSelection()
      : null
  if (activeEditor && commandRange) {
    restoreEditorSelectionRange(activeEditor, commandRange)
  }

  const result = runEditorToolbarCommandWorkflow({
    commandId,
    editorReady: editorReady.value,
    hasEditor: Boolean(activeEditor),
    commandTarget: activeEditor ? getEditorCommandTarget() : null,
    beforeMarkdown: activeEditor ? activeEditor.getMarkdown() : '',
    logger: editorLog,
  })

  if (result.kind === 'open-link-sheet') {
    openLinkSheet(commandRange)
    return
  }

  if (result.kind === 'open-table-sheet') {
    openTableSheet(commandRange)
    return
  }

  if (result.kind === 'insert-image') {
    void insertImageFromAndroidPicker(commandRange)
    return
  }

  if (result.kind === 'handled') {
    syncAfterToolbarCommand(result.beforeMarkdown)
  }
}

function logContentSnapshot(reason: string) {
  const now = Date.now()
  if (reason === 'Edited' && now - lastContentLogAt < 1000) {
    return
  }

  lastContentLogAt = now
  editorLog.debug('content snapshot', {
    reason,
    characters: characterCount.value,
    words: wordCount.value,
    lines: lineCount.value,
  })
}

const { persistLocalDrafts, getCommittedDrafts } = createDraftCommitQueue(localDrafts, records => {
  if (draftReadFailed) throw new Error(t('app.notice.draftLoadFailed'))
  return writeStoredLocalDrafts(records)
})

function persistAndroidRecentDocuments(nextDocuments: RecentDocumentRecord[]) {
  if (!recentIndexComplete) return
  try {
    const stored = writeStoredAndroidRecentDocuments(nextDocuments)
    if (stored) {
      androidRecentDocuments.value = stored
      requestAndroidDocumentGrantCleanup()
      return
    }
  } catch (error) {
    androidDocumentLog.warn('could not update recent documents', { error })
  }
  // A file write may already have succeeded. Keep the last known list and
  // report the metadata failure separately, without failing the document.
  recentIndexComplete = false
  documentIndexFailed.value = true
}

const syncAndroidDocumentGrants = createDocumentGrantSync()

function documentReferencesComplete() {
  return draftsReady.value && !draftReadFailed && recentIndexComplete && pinIndexComplete
    && getCommittedDrafts() !== null && !hasPendingDocumentRecovery()
}

watch(() => documentState.value.sourceUri, requestAndroidDocumentGrantCleanup)

// Fire-and-forget: grant cleanup is background maintenance and must never
// block or fail the recents mutation that triggered it.
function requestAndroidDocumentGrantCleanup() {
  syncAndroidDocumentGrants({
    referencesComplete: documentReferencesComplete(),
    currentDocument: documentState.value,
    localDrafts: localDrafts.value,
    recentDocuments: androidRecentDocuments.value,
  })
    .then(result => {
      if (result && (result.releasedGrantCount > 0 || result.failedReleaseCount > 0)) {
        androidDocumentLog.info('document grant cleanup', result)
      }
    })
    .catch(error => {
      androidDocumentLog.warn('document grant cleanup failed', { error })
    })
}

function persistPinnedDocuments(nextPins: PinnedDocumentRecord[]) {
  if (!pinIndexComplete) return
  try {
    if (writeStoredPinnedDocuments(nextPins)) {
      pinnedDocuments.value = nextPins
      return
    }
  } catch (error) {
    appLog.warn('could not update pinned documents', { error })
  }
  pinIndexComplete = false
  documentIndexFailed.value = true
}

const {
  oneDriveAccountState,
  cloudConnecting,
  cloudBrowserLoading,
  cloudBrowserError,
  cloudBrowserEntries,
  cloudBrowserPath,
  cloudOpeningFileId,
  googleDriveAccountState,
  googleDriveBusy,
  openLocationsNotice,
  showOpenLocations,
  openFileFromLocations,
  showCloudBrowser,
  handleCloudEntryOpen,
  cloudBrowserNavigateUp,
  loadCloudFolder,
  connectOneDrive,
  disconnectOneDrive,
  handleOpenGoogleDrive,
  disconnectGoogleDrive,
  createMarkdownDocumentAtChosenDestination,
  chooseSaveDestination,
  cloudNameProvider,
  cloudNameSuggested,
  resolveCloudDocumentName,
  cloudBrowserSaveModeActive,
  handleCloudSaveHere,
  cancelOneDriveSaveFolderPick,
  googleDriveSaveMode,
  cancelGoogleDriveSaveFolderPick,
  onGoogleDrivePickOverlayKeydown,
  cloudSaveInProgress,
  onCloudSaveOverlayKeydown,
  onSaveDestinationScreenKeydown,
  onOneDriveSaveScreenKeydown,
} = useDocumentLocations({
  currentScreen,
  homeNotice,
  androidMarkdownSettings,
  documentSession,
  acceptAndroidDocument,
})

const {
  captureCurrentDocument,
  isCurrent: isCurrentRevision,
  saveSnapshot,
  persistAndroidRecoveryDraft,
  removeStoredDraft,
  removeAndroidRecoveryDraft,
  saveDraft,
  saveAndroidDocument,
  saveLocalDraftToAndroidDocument,
  saveAndroidDocumentCopy,
  flushCurrentDocument,
} = createCurrentDocumentPersistence({
  currentScreen,
  documentState,
  status,
  onSaveAsStatus: setSaveAsStatus,
  homeNotice,
  localDrafts,
  androidRecentDocuments,
  currentAndroidDocumentCanWrite,
  promptLocalDraftSaveOnExit,
  draftExitPromptOpen,
  androidExitPromptOpen,
  savingLocalDraftToAndroid,
  savingAndroidDocumentCopy,
  getSessionId: () => documentSession.id,
  captureEditorSnapshot,
  closeEditorMenu,
  closeEditorToHome,
  isLocalDraftDocument,
  canSaveAndroidDocumentCopy,
  canPersistLocalDrafts,
  canPersistAndroidRecoveryDrafts,
  getTransientAndroidSaveMessage,
  getAndroidEditorStatus,
  getCommittedDrafts,
  reportIndexFailure: () => { documentIndexFailed.value = true },
  persistLocalDrafts,
  persistAndroidRecentDocuments,
  rememberAndroidDocument,
  clearDraftSaveTimer,
  clearAndroidDocumentSaveTimer,
  scheduleAndroidDocumentSave,
  // Routed: cloud: source URIs save through the cloud plugin, content://
  // URIs through SAF — the whole autosave pipeline stays target-agnostic.
  writeAndroidMarkdownDocument: writeRoutedMarkdownDocument,
  // Creates prompt for a destination first (device / OneDrive / Drive);
  // the workflows only ever see the shared create contract.
  createAndroidMarkdownDocument: createMarkdownDocumentAtChosenDestination,
  getAndroidDocumentUserMessage,
  markdownSaveSettings,
  getAndroidSaveFailureMessage: (error, recovered) => {
    const message = getAndroidDocumentUserMessage(error)
    return recovered ? `${translateKnownText(message)} ${t('app.notice.androidSaveRecovery')}` : message
  },
  fileSaveIssue,
  appLogger: appLog,
  documentLogger: androidDocumentLog,
  draftLogger: draftLog,
})

const { shareCurrentMarkdownDocument, exportCurrentDocumentPdf, cancelCurrentPdfExport } = createDocumentDelivery({
  captureCurrentDocument,
  saveSnapshot,
  isCurrent: isCurrentRevision,
  getSessionId: () => documentSession.id,
  deliveryStatus,
  sharingCurrentDocument,
  exportingPdfDocument,
  closeEditorMenu,
  canShareCurrentDocument,
  markdownSaveSettings,
  imageSharingSettings,
  shareAndroidMarkdownDocument,
  capturePdfRenderer: () => capturePdfRenderer(getEditor()),
  exportAndroidMarkdownPdf,
  getPdfTextDirection: () => appearanceTextSettings.value.textDirection,
  getAndroidDocumentUserMessage,
  documentLogger: androidDocumentLog,
})

function protectAndroidDocumentImportedImages(document: OpenedAndroidDocument) {
  if (!protectImportedImagesInAndroidDocument(document.markdown)) {
    androidDocumentLog.warn('imported image protection could not be updated', {
      sourceUri: document.sourceUri,
    })
  }
}

function rememberAndroidDocument(document: OpenedAndroidDocument) {
  adoptCloudDocument(document)
  protectAndroidDocumentImportedImages(document)
  try {
    persistAndroidRecentDocuments(rememberAndroidRecentDocument(androidRecentDocuments.value, document))
  } catch (error) {
    // A metadata failure must not strand the old editor under the new identity.
    androidDocumentLog.error('could not remember opened document', error)
    homeNotice.value = getAndroidDocumentUserMessage(error)
  }
}

// Android hands the app a grant for the Markdown document alone, so a relative
// image destination such as `images/cover.png` stays unreadable until the user
// also grants the folder holding the document. This resolves what the document
// already links and, when that folder is still unreachable, asks once. Declining
// costs nothing: the images stay hidden and the next open asks again.
async function ensureLocalImageAccess(markdown: string, sourceUri: string | null) {
  let preparation
  try {
    preparation = await prepareAndroidDocumentImages({ sourceUri, markdown })
  } catch (error) {
    androidDocumentLog.warn('Android document image preparation failed', error)
    return
  }

  // Narrows sourceUri for the grant call below, which needs a SAF content URI.
  if (!sourceUri || !shouldOfferAndroidDocumentImageAccess(preparation, sourceUri)) {
    return
  }

  const allow = await requestLocalImageAccessDecision(
    preparation.folderName,
    preparation.unresolvedImageCount,
  )
  if (!allow) {
    return
  }

  try {
    const result = await requestAndroidDocumentImageFolderGrant(sourceUri)
    if (result.granted) {
      await prepareAndroidDocumentImages({ sourceUri, markdown })
    }
  } catch (error) {
    androidDocumentLog.warn('Android document image folder grant failed', error)
  }
}

function requestLocalImageAccessDecision(folderName: string | null, imageCount: number) {
  // A second open while this one is still waiting (an incoming intent, a fast
  // double tap) must not strand the first open on a promise nobody can settle.
  resolveLocalImagePrompt?.(false)
  localImagePromptFolder.value = folderName
  localImagePromptCount.value = imageCount
  localImagePromptOpen.value = true
  return new Promise<boolean>(resolve => {
    resolveLocalImagePrompt = resolve
  })
}

function settleLocalImageAccessPrompt(allow: boolean) {
  const resolve = resolveLocalImagePrompt
  resolveLocalImagePrompt = null
  localImagePromptOpen.value = false
  localImagePromptFolder.value = null
  localImagePromptCount.value = 0
  resolve?.(allow)
}

function acceptAndroidDocument(
  request: DocumentOpenRequest,
  document: OpenedAndroidDocument,
  source: 'picker' | 'recent' = 'picker',
) {
  return request.accept(createAndroidDocumentOpenResult(document, { source, logger: androidDocumentLog }))
}

function canChangeDocumentIndexes(includesAndroid: boolean) {
  return pinIndexComplete && (!includesAndroid || (recentIndexComplete && !draftReadFailed))
}

function canManageHomeSelection() {
  if (!homeSelection.isActive.value) return false
  const includesAndroid = documentItems.value.some(
    item => item.kind === 'android-document' && homeSelection.selectedIds.value.has(item.id),
  )
  return !draftReadFailed && canChangeDocumentIndexes(includesAndroid)
}

const {
  pinSelectedDocuments,
  deleteSelectedDocuments,
  shareSelectedDocuments,
  renameSelectedDocument,
} = createHomeDocumentActions({
  documentItems,
  getSessionId: () => documentSession.id,
  selection: homeSelection,
  homeNotice,
  canChangeDocumentIndexes,
  localDrafts,
  persistLocalDrafts,
  androidRecentDocuments,
  persistAndroidRecentDocuments,
  pinnedDocuments,
  persistPinnedDocuments,
  documentState,
  currentAndroidDocumentCanWrite,
  readAndroidMarkdownDocument: (sourceUri, accountSession) =>
    readRoutedMarkdownDocument(sourceUri, androidMarkdownSettings.value, accountSession),
  shareAndroidMarkdownDocument,
  shareAndroidMarkdownDocuments,
  renameAndroidMarkdownDocument,
  getAndroidDocumentUserMessage,
  imageSharingSettings,
  markdownSaveSettings,
  renameTemporaryAccessMessage: RENAME_TEMPORARY_ACCESS_MESSAGE,
  appLogger: appLog,
  documentLogger: androidDocumentLog,
})
async function openDocument(id: string) {
  const recentDocument = visibleRecentRecords.value.find(record => record.id === id)
  if (!recentDocument) {
    appLog.warn('recent document not found', { id })
    return
  }

  const request = documentSession.beginOpen()
  if (recentDocument.kind === 'local-draft') {
    const draft = localDrafts.value.find(record => record.id === id)
    if (!draft) {
      draftLog.warn('recent local draft not found', { id })
      return
    }

    appLog.info('open recent local document', { id })
    await request.accept({
      documentState: createDocumentStateFromLocalDraft(draft),
      promptLocalDraftSaveOnExit: false,
      currentAndroidDocumentCanWrite: false,
    })
    return
  }

  if (recentDocument.kind === 'android-document' && recentDocument.sourceUri) {
    homeNotice.value = null
    try {
      const document = await readRoutedMarkdownDocument(
        recentDocument.sourceUri,
        androidMarkdownSettings.value,
      )
      await acceptAndroidDocument(request, document, 'recent')
    } catch (error) {
      if (!request.isCurrent()) return
      homeNotice.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.error('open recent Android document failed', {
        id,
        sourceUri: recentDocument.sourceUri,
        error,
      })
    }
    return
  }

  appLog.warn('recent document type is not openable yet', {
    id,
    kind: recentDocument.kind,
  })
}

async function openLastEditedDocumentOnStartup() {
  const recentDocument = recentDocumentRecords.value[0]
  if (!recentDocument) {
    return
  }

  appLog.info('open last edited document on startup', {
    id: recentDocument.id,
    kind: recentDocument.kind,
  })
  await openDocument(recentDocument.id)
}

function applyDocumentStartupAction() {
  if (currentScreen.value !== 'home') {
    return
  }

  if (documentSettings.value.startUpAction === 'blank') {
    newDocument()
    return
  }

  if (documentSettings.value.startUpAction === 'lastEdit') {
    void openLastEditedDocumentOnStartup()
  }
}

function newDocument() {
  appLog.info('create new local document')
  void documentSession.beginOpen().accept({
    documentState: createUntitledDocument({ autosaveTarget: 'local-draft' }),
    promptLocalDraftSaveOnExit: true,
    currentAndroidDocumentCanWrite: false,
    focus: true,
  })
}

function openEditorSearch() {
  if (!hasEditor()) {
    return
  }

  closeEditorMenu()
  closeEditorToolbar()
  // Also cancels an outline open that is still waiting for the viewport,
  // so the two surfaces can never end up open at the same time.
  closeEditorOutline()
  standDownResume('search opened')
  endSelectionCaretSession('search opened')
  openEditorSearchBar()
  appLog.info('editor search opened')
}

// MIUI WebViews rasterize CJK identically at every font-weight (see
// cjkBoldCompensation.ts), so bold Markdown needs stroke compensation there.
async function installCjkBoldCompensation() {
  const diagnostics = await getAdvancedDiagnostics()
  const compensate = shouldCompensateCjkBold(diagnostics.manufacturer)
  applyCjkBoldCompensation(compensate)
  if (compensate) {
    appLog.info('cjk bold compensation enabled', { manufacturer: diagnostics.manufacturer })
  }
}

function closeEditorToHome() {
  documentSession.close()
  destroyEditor()
  homeTab.value = HOME_TABS.DOCUMENTS
  settingsPage.value = DEFAULT_SETTINGS_PAGE
  currentScreen.value = 'home'
}

function setHomeTab(tab: HomeTab) {
  homeTab.value = tab
  settingsPage.value = DEFAULT_SETTINGS_PAGE
}

function setSettingsPage(page: SettingsPage) {
  settingsPage.value = page
}

function readExitSnapshot() {
  const editor = getEditor()
  if (editor?.isComposing) editor.finishEditing()
  return captureCurrentDocument()
}

async function saveForExit(snapshot: DocumentSnapshot) {
  return isSaved(await saveSnapshot(snapshot))
}

async function showHome() {
  appLog.info('show recent home')
  // An exit prompt may leave the same workspace and its delivery active.
  saveAsStatus.value = ''
  closeEditorMenu()
  closeEditorToolbar()
  closeEditorOutline()
  standDownResume('leaving editor')
  endSelectionCaretSession('leaving editor')
  // Leaving the editor: clear highlights without refocusing the editor.
  closeEditorSearch({ restoreCursor: false })

  const saveAction = getShowHomeDocumentSaveAction(documentState.value.autosaveTarget)
  const result = await saveBeforeLeaving(documentSession.beginExit(), readExitSnapshot, saveForExit)
  if (!result) return
  const { saved } = result
  if (saveAction === 'save-android-document') {
    const afterSaveAction = getShowHomeAfterAndroidSaveAction({
      saved,
      shouldPromptAndroidExitAfterSaveFailure: shouldPromptAndroidExitAfterSaveFailure(),
    })

    if (afterSaveAction === 'open-android-exit-prompt') {
      androidExitPromptOpen.value = true
      return
    }

    if (afterSaveAction === 'stay-editor') {
      return
    }
  } else {
    if (!saved && canPersistLocalDrafts()) return
    const afterSaveAction = getShowHomeAfterLocalDraftSaveAction({
      shouldPromptLocalDraftSaveToDevice: !saved || shouldPromptLocalDraftSaveToDevice(),
    })

    if (afterSaveAction === 'open-local-draft-exit-prompt') {
      draftExitPromptOpen.value = true
      return
    }
  }

  closeEditorToHome()
}

async function keepAndroidRecoveryAndShowHome() {
  const sourceUri = documentState.value.sourceUri
  if (!sourceUri || !canPersistAndroidRecoveryDrafts()) return
  const result = await saveBeforeLeaving(
    documentSession.beginExit(), readExitSnapshot,
    snapshot => persistAndroidRecoveryDraft(sourceUri, snapshot.document.markdown),
  )
  if (!result) return
  if (!result.saved) {
    setSaveAsStatus('')
    status.value = 'Autosave failed'
    return
  }
  homeNotice.value = ANDROID_EXIT_RECOVERY_MESSAGE
  closeEditorToHome()
}

async function discardAndroidChangesAndShowHome() {
  const sourceUri = documentState.value.sourceUri
  const isCurrent = documentSession.beginExit()
  const before = readExitSnapshot()
  if (sourceUri && !await removeAndroidRecoveryDraft(sourceUri)) return
  const after = isCurrent() && readExitSnapshot()
  if (!before || !after || !sameRevision(before, after)) return

  homeNotice.value = ANDROID_EXIT_DISCARD_MESSAGE
  closeEditorToHome()
}

// An incoming Intent could not durably preserve the current document. Keep the
// editor mounted and let the user decide instead of silently replacing it.
function confirmIncomingOpenAfterBlockedPreserve(request: {
  incomingName: string
  proceed: () => Promise<void>
}) {
  // The safety prompt must be the only surface on screen so it is visible and
  // Android Back answers it — otherwise an open menu/outline (z-index 40) would
  // cover it. Close transient editor chrome WITHOUT touching the editor, which
  // stays mounted with its unsaved content.
  closeEditorMenu()
  closeEditorToolbar()
  closeEditorOutline()
  closeEditorSearch({ restoreCursor: false })
  closeLinkSheet()
  closeTableSheet()
  draftExitPromptOpen.value = false
  androidExitPromptOpen.value = false

  viewerMedia.value = null
  pendingIncomingOpenProceed = request.proceed
  incomingOpenName.value = request.incomingName
  incomingOpenPromptOpen.value = true
  appLog.warn('incoming open blocked: current document could not be preserved', {
    incomingName: request.incomingName,
  })
}

function keepEditingInsteadOfIncomingOpen() {
  pendingIncomingOpenProceed = null
  incomingOpenPromptOpen.value = false
  incomingOpenName.value = ''
  // Resume the queue: any intent that arrived while the prompt was open runs now.
  void incomingDocuments.resolveIncomingDecision()
}

async function discardCurrentAndOpenIncoming() {
  const proceed = pendingIncomingOpenProceed
  pendingIncomingOpenProceed = null
  incomingOpenPromptOpen.value = false
  incomingOpenName.value = ''
  try {
    if (proceed) {
      await proceed()
    }
  } catch (error) {
    const message = getAndroidDocumentUserMessage(error)
    homeNotice.value = message
    status.value = message
    androidDocumentLog.error('open incoming Android document after discard failed', error)
  } finally {
    // Always release the decision gate, even when the deferred open fails.
    // Otherwise every future incoming Intent stays queued with no prompt left
    // on screen to resume it.
    if (!incomingOpenPromptOpen.value) void incomingDocuments.resolveIncomingDecision()
  }
}

function requestLifecycleFlush(reason: string) {
  void flushCurrentDocument(reason)
  // Same lifecycle moments the document flush uses; the position write is
  // independent of the save pipeline and never dirties the document.
  void persistResumePosition(reason)
}

// The visible dialog and the hardware Back button share one priority order.
const backButtonAction = computed(() =>
  getAppBackButtonAction({
    currentScreen: currentScreen.value,
    homeTab: homeTab.value,
    settingsPage: settingsPage.value,
    incomingOpenPromptOpen: incomingOpenPromptOpen.value,
    androidExitPromptOpen: androidExitPromptOpen.value,
    draftExitPromptOpen: draftExitPromptOpen.value,
    localImagePromptOpen: localImagePromptOpen.value,
    linkSheetOpen: linkSheetOpen.value,
    tableSheetOpen: tableSheetOpen.value,
    editorMenuOpen: editorMenuOpen.value,
    editorOutlineOpen: editorOutlineOpen.value,
    editorSearchOpen: editorSearchOpen.value,
    editorToolbarExpanded: editorToolbarExpanded.value,
    editorSourceModeActive: workspace.value.mode === 'source',
    editorReadingModeActive: workspace.value.mode === 'reading',
    homeSelectionActive: homeSelection.isActive.value,
    homeSheetOpen: homeDeleteSheetOpen.value || homeRenameSheetOpen.value || homeSelectionMenuOpen.value,
    cloudBrowserAtRoot: cloudBrowserPath.value.length === 0,
    cloudBrowserSaveModeActive: cloudBrowserSaveModeActive.value,
    cloudNameSheetOpen: cloudNameProvider.value !== null,
    googleDriveFolderPickActive: googleDriveSaveMode.value !== null,
    cloudSaveInProgress: cloudSaveInProgress.value !== null,
  }),
)

async function handleAppBackButton() {
  appLog.info('Android back button pressed', {
    screen: currentScreen.value,
    homeTab: homeTab.value,
    settingsPage: settingsPage.value,
    promptOpen: draftExitPromptOpen.value,
    androidExitPromptOpen: androidExitPromptOpen.value,
    menuOpen: editorMenuOpen.value,
    outlineOpen: editorOutlineOpen.value,
    searchOpen: editorSearchOpen.value,
    toolbarOpen: editorToolbarExpanded.value,
    sourceModeOpen: sourceModeActive.value,
  })

  if (viewerMedia.value) {
    viewerMedia.value = null
    return
  }

  switch (backButtonAction.value) {
    case 'close-incoming-open-prompt':
      keepEditingInsteadOfIncomingOpen()
      return
    case 'close-local-image-prompt':
      settleLocalImageAccessPrompt(false)
      return
    case 'close-android-exit-prompt':
      androidExitPromptOpen.value = false
      status.value = getAndroidEditorStatus()
      return
    case 'close-home-sheet':
      homeSelectionMenuOpen.value = false
      homeDeleteSheetOpen.value = false
      homeRenameSheetOpen.value = false
      return
    case 'clear-home-selection':
      homeSelection.clear()
      return
    case 'close-local-draft-exit-prompt':
      draftExitPromptOpen.value = false
      if (isLocalDraftDocument()) status.value = getLocalDraftStatus()
      return
    case 'close-link-sheet':
      closeLinkSheet()
      return
    case 'close-table-sheet':
      closeTableSheet()
      return
    case 'close-editor-menu':
      closeEditorMenu()
      return
    case 'close-editor-reading-mode':
      toggleReadingMode()
      return
    case 'close-editor-source-mode':
      // Back dismisses the mode like a panel; the controller falls back to
      // the last known textarea caret for the WYSIWYG hand-back.
      exitSourceMode(null)
      return
    case 'close-editor-outline':
      closeEditorOutline()
      return
    case 'close-editor-search':
      closeEditorSearch()
      return
    case 'close-editor-toolbar':
      closeEditorToolbar()
      return
    case 'show-home':
      if (currentScreen.value === 'editor') await showHome()
      else currentScreen.value = 'home'
      return
    case 'show-open-locations':
      currentScreen.value = 'open-locations'
      return
    case 'cancel-save-destination':
      chooseSaveDestination(null)
      return
    case 'cancel-cloud-name':
      resolveCloudDocumentName(null)
      return
    case 'cancel-google-folder-pick':
      cancelGoogleDriveSaveFolderPick()
      return
    case 'cancel-onedrive-folder-pick':
      cancelOneDriveSaveFolderPick()
      return
    case 'ignore-cloud-save':
      // A cloud create is in flight; Back settles after it does.
      return
    case 'cloud-browser-up':
      await cloudBrowserNavigateUp()
      return
    case 'show-settings-index':
      settingsPage.value = SETTINGS_PAGES.INDEX
      return
    case 'show-documents-tab':
      homeTab.value = HOME_TABS.DOCUMENTS
      settingsPage.value = DEFAULT_SETTINGS_PAGE
      return
    case 'exit-app':
      documentSession.invalidate()
      try {
        await App.exitApp()
      } catch (error) {
        appLog.warn('Android back exit unavailable', error)
      }
  }
}

function installAppLifecycleListeners() {
  if (appLifecycleListeners) {
    return
  }

  appLifecycleListeners = installAppLifecycleListenerHandles({
    onBackButton: handleAppBackButton,
    onDocumentHidden: () => requestLifecycleFlush('document hidden'),
    onPageHide: () => requestLifecycleFlush('page hide'),
    onPause: () => requestLifecycleFlush('app pause'),
    onInactive: () => requestLifecycleFlush('app inactive'),
    logger: appLog,
  })
}

const choosingDestination = computed(() => savingLocalDraftToAndroid.value || savingAndroidDocumentCopy.value)
const incomingDocuments = createIncomingDocumentOrchestration({
  beginOpen: documentSession.beginOpen,
  hasDocument: () => documentSession.id !== null,
  isChoosingDestination: () => choosingDestination.value,
  localDrafts,
  homeNotice,
  status,
  sharedTextImportedMessage: SHARED_TEXT_IMPORTED_MESSAGE,
  incomingFileImportedMessage: INCOMING_FILE_IMPORTED_MESSAGE,
  openWithTemporaryAccessMessage: OPEN_WITH_TEMPORARY_ACCESS_MESSAGE,
  shareTemporaryAccessMessage: SHARE_TEMPORARY_ACCESS_MESSAGE,
  protectIncomingDocumentImages: protectAndroidDocumentImportedImages,
  saveSnapshot,
  readExitSnapshot,
  canPersistLocalDrafts,
  persistLocalDrafts,
  confirmIncomingOpenAfterBlockedPreserve,
  getAndroidDocumentUserMessage,
  appLogger: appLog,
  documentLogger: androidDocumentLog,
})

watch(choosingDestination, active => {
  if (!active) void incomingDocuments.resumeAfterSaveAs()
})

function removeAppLifecycleListeners() {
  appLifecycleListeners?.remove()
  appLifecycleListeners = null

  incomingDocuments.removeListeners()
}

async function keepLocalDraftAndShowHome() {
  appLog.info('keep local draft and show recent home')
  const result = await saveBeforeLeaving(documentSession.beginExit(), readExitSnapshot, saveForExit)
  if (!result?.saved) return
  promptLocalDraftSaveOnExit.value = false
  closeEditorToHome()
}

async function discardLocalDraftAndShowHome() {
  // When storage is read-only, discard only this session's unsaved edits.
  if (draftReadFailed) {
    promptLocalDraftSaveOnExit.value = false
    return closeEditorToHome()
  }
  appLog.info('discard local draft and show recent home', { id: documentState.value.id })
  const isCurrent = documentSession.beginExit()
  const before = readExitSnapshot()
  if (!await removeStoredDraft(documentState.value.id) || !isCurrent()) return
  const after = readExitSnapshot()
  if (!before || !after || !sameRevision(before, after)) return
  promptLocalDraftSaveOnExit.value = false
  closeEditorToHome()
}

async function clearLocalDraftMaintenanceState() {
  if (draftReadFailed) throw new Error(t('app.notice.draftLoadFailed'))
  clearDraftSaveTimer()
  await persistLocalDrafts(() => [])
  if (documentState.value.autosaveTarget === 'local-draft') {
    documentState.value = createUntitledDocument({ autosaveTarget: 'local-draft' })
    promptLocalDraftSaveOnExit.value = false
  }
  draftLog.info('cleared local drafts from Advanced maintenance')
}

function resetSettingsMaintenanceState() {
  clearSettings()
  setLocalePreference(AUTO_APP_LOCALE)
  appLog.info('reset settings from Advanced maintenance')
}

async function cleanImportedImagesMaintenanceState() {
  if (draftReadFailed) {
    throw new Error(t('app.notice.draftLoadFailed'))
  }
  if (!isAndroidImageImportAvailable()) {
    throw new Error(t('settings.maintenance.cleanImagesUnavailable'))
  }

  const current = documentState.value
  const { sourceUri, markdown } = current
  const drafts = localDrafts.value
  const recents = androidRecentDocuments.value
  let result: ImportedAndroidImageCleanupResult | null
  try {
    result = await cleanupUnusedImportedImages({
      currentDocument: { sourceUri, markdown },
      localDrafts: drafts,
      recentDocuments: recents,
      referencesCurrent: () => documentReferencesComplete()
        && current === documentState.value && current.markdown === markdown && current.sourceUri === sourceUri
        && drafts === localDrafts.value && recents === androidRecentDocuments.value,
      readRecentMarkdown: uri => isCloudSourceUri(uri)
        ? readCloudMarkdownForImageScan(uri, androidMarkdownSettings.value)
        : readRoutedMarkdownDocument(uri, androidMarkdownSettings.value),
    })
  } catch (error) {
    if (error instanceof ImportedImageCleanupBlockedError) {
      if (error.code === 'REFERENCES_UNVERIFIED') {
        throw new Error(t('settings.maintenance.cleanImagesBlocked'), { cause: error })
      }
      throw new Error(
        t(error.unreadableDocumentCount === 1
          ? 'settings.maintenance.cleanImagesUnreadable.one'
          : 'settings.maintenance.cleanImagesUnreadable.other', {
          count: error.unreadableDocumentCount,
        }),
        { cause: error },
      )
    }
    throw error
  }

  if (!result) return { message: t('settings.maintenance.cleanImagesNone') }
  androidDocumentLog.info('cleaned unused imported images from Advanced maintenance', result)
  if (result.removedFileCount === 0) {
    if (result.failedFileCount > 0) {
      return {
        message: t(result.failedFileCount === 1
          ? 'settings.maintenance.cleanImagesFailed.one'
          : 'settings.maintenance.cleanImagesFailed.other', {
          count: result.failedFileCount,
        }),
      }
    }
    return { message: t('settings.maintenance.cleanImagesNone') }
  }

  const params = {
    count: result.removedFileCount,
    size: formatImportedImageStorageBytes(result.removedBytes, locale.value),
    failed: result.failedFileCount,
  }
  return {
    message: t(
      result.failedFileCount > 0
        ? (result.removedFileCount === 1
            ? 'settings.maintenance.cleanImagesPartial.one'
            : 'settings.maintenance.cleanImagesPartial.other')
        : (result.removedFileCount === 1
            ? 'settings.maintenance.cleanImagesSuccess.one'
            : 'settings.maintenance.cleanImagesSuccess.other'),
      params,
    ),
  }
}

async function runAdvancedMaintenanceAction(action: AdvancedMaintenanceActionId) {
  if (action === 'exportLogs') {
    const result = await exportNativeLogs()
    if (!result) {
      throw new Error(t('settings.maintenance.exportLogsUnavailable'))
    }
    loggingLog.info('exported native logs', result)
    return
  }

  if (action === 'cleanImportedImages') {
    return cleanImportedImagesMaintenanceState()
  }

  if (action === 'clearDrafts') {
    await clearLocalDraftMaintenanceState()
    return
  }

  resetSettingsMaintenanceState()
}

onMounted(async () => {
  appLog.info('app mounted')
  installAppLifecycleListeners()
  systemColorSchemeCleanup = watchSystemColorScheme(prefersDark => {
    systemPrefersDark.value = prefersDark
  })
  const { status: draftStatus, records: restoredDrafts } = await restoreStoredLocalDrafts()
  draftReadFailed = draftStatus !== 'complete'
  if (draftReadFailed) {
    homeNotice.value = 'Could not load drafts. Reopen the app to try again.'
    draftLog.error('could not load all local drafts', { draftStatus })
  }
  const recents = readStoredAndroidRecentDocumentIndex()
  const pins = readStoredPinnedDocumentIndex()
  recentIndexComplete = recents.status === 'complete'
  pinIndexComplete = pins.status === 'complete'
  documentIndexFailed.value = !recentIndexComplete || !pinIndexComplete

  androidRecentDocuments.value = recents.records
  pinnedDocuments.value = pins.records

  localDrafts.value = restoredDrafts
  const visibleDraft = restoredDrafts.find(draft => shouldShowLocalDraftRecord(draft.id))
  documentState.value = visibleDraft
    ? createDocumentStateFromLocalDraft(visibleDraft)
    : createUntitledDocument({ autosaveTarget: 'local-draft' })
  draftsReady.value = true

  // Prune against everything in storage, not the filtered home list — hidden
  // recovery drafts and setting-disabled drafts still exist and keep pins.
  const storedDocumentIds = [
    ...localDrafts.value.map(draft => draft.id),
    ...androidRecentDocuments.value.map(record => record.id),
  ]
  if (!draftReadFailed && recentIndexComplete) {
    const prunedPins = prunePinnedDocuments(pinnedDocuments.value, storedDocumentIds)
    if (pinIndexComplete && prunedPins.length !== pinnedDocuments.value.length) {
      persistPinnedDocuments(prunedPins)
    }
    const positionsUpdated = pruneStoredResumePositions(new Set([
      ...restoredDrafts.map(draft => `local-draft:${draft.id}`),
      ...recents.records.map(record => `android-document:${record.sourceUri}`),
    ]))
    if (!positionsUpdated) documentIndexFailed.value = true
  }

  draftLog.info('local draft checked', {
    restoredDrafts: localDrafts.value.length,
    restoredAndroidDocuments: androidRecentDocuments.value.length,
    characters: characterCount.value,
  })

  // Releases grants left pending by a previous session (for example the app
  // was killed between a recents mutation and its cleanup call).
  requestAndroidDocumentGrantCleanup()

  // Restore the only copy of a temporary document before a launch Intent can
  // arrive. Incoming opens must preserve it even while the editor is mounting.
  const handoff = consumeEditorRecoveryHandoff()
  if (handoff) {
    void documentSession.beginOpen().accept({ ...handoff, statusAfterOpen: handoff.status })
  }
  // A pending launch Intent or an explicit tap supersedes the startup preference.
  const startup = handoff ? null : documentSession.beginOpen()
  incomingDocuments.installListeners()
  startupActionTimer = window.setTimeout(() => {
    startupActionTimer = null
    if (startup?.isCurrent()) applyDocumentStartupAction()
  }, 0)

  void installCjkBoldCompensation()

  if (isNativeLoggerAvailable()) {
    getNativeLogInfo().then(info => {
      if (info) {
        loggingLog.info('native logging ready', info)
      } else {
        loggingLog.warn('native logging unavailable')
      }
    })
  }
})

onBeforeUnmount(() => {
  appLog.info('app before unmount')
  if (startupActionTimer !== null) {
    window.clearTimeout(startupActionTimer)
    startupActionTimer = null
  }
  removeAppLifecycleListeners()
  systemColorSchemeCleanup?.()
  systemColorSchemeCleanup = null
  if (documentState.value.autosaveTarget === 'android-document') {
    void saveAndroidDocument()
  } else {
    void saveDraft()
  }
  documentSession.close()
  destroyEditor()
})
</script>

<template>
  <HomeScreen
    v-if="currentScreen === 'home' && draftsReady"
    v-model:selection-menu-open="homeSelectionMenuOpen"
    :active-tab="homeTab"
    :settings-page="settingsPage"
    :continue-document="homeDocumentSections.continueItem"
    :pinned-documents="homeDocumentSections.pinnedItems"
    :earlier-documents="homeDocumentSections.earlierItems"
    :empty-state="draftReadFailed || documentIndexFailed ? 'unavailable' : localDrafts.length ? 'hidden' : 'empty'"
    :can-manage-selection="canManageHomeSelection()"
    :hidden-document-count="hiddenHomeDocumentCount"
    :notice="displayHomeNotice"
    :selection-active="homeSelection.isActive.value"
    :selection-count="homeSelection.count.value"
    :selected-ids="homeSelection.selectedIds.value"
    :all-selected-pinned="allSelectedDocumentsPinned"
    :delete-sheet-open="homeDeleteSheetOpen"
    :rename-sheet-open="homeRenameSheetOpen"
    :run-maintenance-action="runAdvancedMaintenanceAction"
    @new-document="newDocument"
    @open-document="openDocument"
    @open-file="showOpenLocations"
    @show-all-documents="homeListExpanded = true"
    @set-tab="setHomeTab"
    @set-settings-page="setSettingsPage"
    @select-document="homeSelection.beginWith"
    @toggle-document="homeSelection.toggle"
    @exit-selection="homeSelection.clear"
    @pin-selected="pinSelectedDocuments"
    @delete-selected="deleteSelectedDocuments"
    @share-selected="shareSelectedDocuments"
    @rename-selected="renameSelectedDocument"
    @update:delete-sheet-open="open => (homeDeleteSheetOpen = open)"
    @update:rename-sheet-open="open => (homeRenameSheetOpen = open)"
  />

  <OpenLocationsScreen
    v-else-if="currentScreen === 'open-locations'"
    :one-drive-state="oneDriveAccountState"
    :google-drive-state="googleDriveAccountState"
    :google-drive-busy="googleDriveBusy"
    :notice="openLocationsNotice"
    @back="currentScreen = 'home'"
    @open-this-phone="openFileFromLocations"
    @browse-all="openFileFromLocations"
    @open-one-drive="showCloudBrowser"
    @open-google-drive="handleOpenGoogleDrive"
    @disconnect-one-drive="disconnectOneDrive"
    @disconnect-google-drive="disconnectGoogleDrive"
  />

  <CloudBrowserScreen
    v-else-if="currentScreen === 'cloud-browser' && !cloudBrowserSaveModeActive"
    :account-state="oneDriveAccountState"
    :connecting="cloudConnecting"
    :loading="cloudBrowserLoading"
    :error-message="cloudBrowserError"
    :entries="cloudBrowserEntries"
    :folders="cloudBrowserPath"
    :opening-file-id="cloudOpeningFileId"
    @back="
      cloudBrowserPath.length > 0 ? cloudBrowserNavigateUp() : (currentScreen = 'open-locations')
    "
    @connect="connectOneDrive"
    @disconnect="disconnectOneDrive"
    @open-entry="handleCloudEntryOpen"
    @retry="loadCloudFolder"
  />

  <EditorScreen
    v-else-if="draftsReady"
    ref="editorScreen"
    v-model:link-text="linkText"
    v-model:link-url="linkUrl"
    v-model:table-rows="tableRows"
    v-model:table-columns="tableColumns"
    :document-title="displayDocumentTitle"
    :workspace="workspace"
    :delivery-status="translateKnownText(deliveryStatus)"
    :back-action="backButtonAction"
    :editor-ready="editorReady"
    :editor-failed="editorFailed"
    :recovery-reload-blocked="recoveryReloadBlocked"
    :toolbar-visible="toolbarSettings.displayMode !== 'hidden'"
    :toolbar-expanded="editorToolbarExpanded"
    :toolbar-panel="editorToolbarPanel"
    :toolbar-compact="toolbarSettings.compact"
    :toolbar-caret-in-table="editorCaretInTable"
    :quick-toolbar-commands="toolbarSettings.quickCommands"
    :word-count="wordCount"
    :character-count="characterCount"
    :line-count="lineCount"
    :sharing="sharingCurrentDocument"
    :exporting-pdf="exportingPdfDocument"
    :saving-to-device="savingLocalDraftToAndroid"
    :saving-copy="savingAndroidDocumentCopy"
    :exit-message="getExitPromptMessage()"
    :incoming-open-name="incomingOpenName"
    :text-direction="appearanceTextSettings.textDirection"
    :editor-style-vars="editorStyleVars"
    :can-paste-selection="selectionClipboardHasText"
    :selection-caret-session="selectionCaretSessionActive"
    :selected-image="selectedImage"
    :selection-custom-commands="selectionToolbarSettings.customCommands"
    :selection-custom-rows="selectionToolbarSettings.rows"
    :link-overlay-enabled="editingSettings.linkPopup"
    :toolbar-syntax="editingSettings"
    :search-open="editorSearchOpen"
    :search-query="editorSearchQuery"
    :search-match-count="editorSearchMatchCount"
    :search-active-index="editorSearchActiveIndex"
    :search-replace-open="editorSearchReplaceOpen"
    :search-replace-value="editorSearchReplaceValue"
    :search-case-sensitive="editorSearchCaseSensitive"
    :search-replace-all-count="editorSearchReplaceAllCount"
    :outline-items="editorOutlineItems"
    :resume-card-visible="resumeCardVisible"
    :resume-card-text="resumeCardText"
    :source-text="sourceModeText"
    :source-entry-caret="sourceModeEntryCaret"
    :source-focus-on-enter="sourceModeFocusOnEnter"
    @toggle-reading-mode="toggleReadingMode"
    @toggle-source-mode="toggleSourceModeFromScreen"
    @source-blur="onEditorBlur"
    @update:source-text="
      (value: string, caret: { start: number, end: number } | null) =>
        sourceMode.updateText(value, caret)
    "
    @back="showHome"
    @cancel-exit="handleAppBackButton"
    @retry-save="flushCurrentDocument('retry save')"
    @dismiss-delivery="setSaveAsStatus('')"
    @cancel-pdf="cancelCurrentPdfExport"
    @composition-change="pendingComposition = $event"
    @retry-editor="retryEditorFromRecovery"
    @search="openEditorSearch"
    @close-search="closeEditorSearch()"
    @update:search-query="setEditorSearchQuery"
    @search-next="findNextEditorSearchMatch"
    @search-previous="findPreviousEditorSearchMatch"
    @toggle-search-replace="toggleEditorSearchReplace"
    @update:search-replace-value="setEditorSearchReplaceValue"
    @toggle-search-case="toggleEditorSearchCase"
    @search-replace-current="replaceCurrentEditorSearchMatch"
    @search-replace-all="replaceAllEditorSearchMatches"
    @open-outline="openEditorOutline"
    @close-outline="closeEditorOutline"
    @select-outline-heading="selectEditorOutlineHeading"
    @fold-outline="setEditorOutlineCollapsed"
    @resume-activate="activateEditorResume"
    @resume-dismiss="dismissResumeCard('dismiss button')"
    @toggle-menu="toggleEditorMenuExclusive"
    @close-menu="closeEditorMenu"
    @share="shareCurrentMarkdownDocument"
    @export-pdf="exportCurrentDocumentPdf"
    @save-to-device="saveLocalDraftToAndroidDocument"
    @save-copy="saveAndroidDocumentCopy"
    @run-toolbar-command="runEditorToolbarCommand"
    @run-table-command="runEditorTableCommand"
    @run-selection-command="runEditorSelectionCommand"
    @dismiss-selection="dismissSelectionToolbar"
    @toggle-toolbar="toggleEditorToolbarExclusive"
    @set-toolbar-panel="setEditorToolbarPanel"
    @close-link-sheet="closeLinkSheet"
    @insert-link="insertLinkFromSheet"
    @close-table-sheet="closeTableSheet"
    @insert-table="insertTableFromSheet"
    @save-draft-to-device="saveLocalDraftToAndroidDocument({ returnHomeAfterSave: true })"
    @keep-local-draft="keepLocalDraftAndShowHome"
    @discard-local-draft="discardLocalDraftAndShowHome"
    @save-android-copy="saveAndroidDocumentCopy({ returnHomeAfterSave: true })"
    @keep-android-recovery="keepAndroidRecoveryAndShowHome"
    @discard-android-changes="discardAndroidChangesAndShowHome"
    @keep-incoming="keepEditingInsteadOfIncomingOpen"
    @discard-incoming="discardCurrentAndOpenIncoming"
    @editor-host-change="setEditorElement"
  />

  <MediaViewer
    v-if="viewerMedia"
    :media="viewerMedia"
    :dark="isDarkAppTheme(resolvedAppTheme)"
    @close="viewerMedia = null"
  />

  <!-- The save-as screens overlay the still-mounted editor: unmounting it
       would tear down the Muya session mid-save (#198 review). -->
  <div
    v-if="currentScreen === 'save-locations'"
    ref="saveDestinationScreen"
    class="save-flow-screen"
    role="dialog"
    aria-modal="true"
    aria-labelledby="open-locations-title"
    tabindex="-1"
    @keydown="onSaveDestinationScreenKeydown"
  >
    <OpenLocationsScreen
      mode="save"
      :one-drive-state="oneDriveAccountState"
      :google-drive-state="googleDriveAccountState"
      :google-drive-busy="null"
      :notice="openLocationsNotice"
      @back="chooseSaveDestination(null)"
      @open-this-phone="chooseSaveDestination('device')"
      @open-one-drive="chooseSaveDestination('onedrive')"
      @open-google-drive="chooseSaveDestination('googledrive')"
    />
  </div>

  <div
    v-else-if="currentScreen === 'cloud-browser' && cloudBrowserSaveModeActive"
    ref="oneDriveSaveScreen"
    class="save-flow-screen"
    role="dialog"
    aria-modal="true"
    aria-labelledby="cloud-browser-title cloud-browser-folder"
    tabindex="-1"
    @keydown="onOneDriveSaveScreenKeydown"
  >
    <CloudBrowserScreen
      :account-state="oneDriveAccountState"
      :connecting="cloudConnecting"
      :loading="cloudBrowserLoading"
      :error-message="cloudBrowserError"
      :entries="cloudBrowserEntries"
      :folders="cloudBrowserPath"
      :opening-file-id="cloudOpeningFileId"
      :save-mode="true"
      @back="
        cloudBrowserPath.length > 0 ? cloudBrowserNavigateUp() : cancelOneDriveSaveFolderPick()
      "
      @cancel="cancelOneDriveSaveFolderPick"
      @connect="connectOneDrive"
      @open-entry="handleCloudEntryOpen"
      @retry="loadCloudFolder"
      @save-here="handleCloudSaveHere"
    />
  </div>

  <LocalImageAccessPrompt
    v-if="localImagePromptOpen"
    :folder-name="localImagePromptFolder"
    :image-count="localImagePromptCount"
    @allow="settleLocalImageAccessPrompt(true)"
    @decline="settleLocalImageAccessPrompt(false)"
  />

  <CloudNameSheet
    v-if="cloudNameProvider"
    :suggested-name="cloudNameSuggested"
    :google-drive="cloudNameProvider === 'googledrive'"
    @confirm="resolveCloudDocumentName"
    @cancel="resolveCloudDocumentName(null)"
  />

  <section
    v-if="googleDriveSaveMode"
    ref="googleDrivePickOverlay"
    class="draft-save-sheet save-flow-modal"
    role="dialog"
    aria-modal="true"
    aria-labelledby="drive-folder-pick-title"
    tabindex="-1"
    @keydown="onGoogleDrivePickOverlayKeydown"
  >
    <div class="draft-save-panel">
      <h2 id="drive-folder-pick-title">
        {{ t(googleDriveSaveMode === 'root' ? 'openLocations.cloudConnecting' : 'saveAs.drivePickingFolder') }}
      </h2>
      <div class="draft-save-actions">
        <button type="button" @click="cancelGoogleDriveSaveFolderPick">
          {{ t('saveAs.cancel') }}
        </button>
      </div>
    </div>
  </section>

  <section
    v-if="cloudSaveInProgress !== null"
    ref="cloudSaveOverlay"
    class="draft-save-sheet save-flow-modal"
    role="dialog"
    aria-modal="true"
    aria-labelledby="cloud-save-progress-title"
    tabindex="-1"
    data-testid="cloud-save-progress"
    @keydown="onCloudSaveOverlayKeydown"
  >
    <div class="draft-save-panel">
      <h2 id="cloud-save-progress-title">{{ t('saveAs.saving') }}</h2>
    </div>
  </section>
</template>
