import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch, type Ref } from 'vue'
import {
  createAndroidMarkdownDocument,
  getAndroidDocumentErrorCode,
  getAndroidDocumentUserMessage,
  openAndroidMarkdownDocument,
  type OpenedAndroidDocument,
} from '../../lib/androidDocuments'
import {
  disconnectCloudAccount,
  getCloudAccountState,
  isCloudDocumentAccessAvailable,
  listCloudFolder,
  readCloudDocument,
  type CloudAccountState,
  type CloudAuthEvent,
  type CloudFolderEntry,
} from '../../lib/cloudDocuments'
import { createCloudAuthFlow } from '../cloud-documents/cloudAuthFlow'
import type { AppScreen } from '../../lib/appExitDecisions'
import { translateKnownText } from '../../lib/i18n'
import { createLogger } from '../../lib/logger'
import { useModalFocus } from '../../lib/modalFocus'
import { openAndroidMarkdownDocumentWorkflow } from '../android-documents/androidDocumentOpenWorkflow'
import {
  createRoutedCloudDocument,
  toOpenedDocumentFromCloud,
  type RoutedDocument,
} from '../cloud-documents/cloudDocumentBridge'
import type { createDocumentSession, DocumentOpenRequest } from '../document-session/documentSession'
import type { AndroidMarkdownSettings, MarkdownEncoding } from '../settings/advancedSettings'

interface LocationOptions {
  currentScreen: Ref<AppScreen>
  homeNotice: Ref<string | null>
  androidMarkdownSettings: Ref<AndroidMarkdownSettings>
  documentSession: ReturnType<typeof createDocumentSession>
  acceptAndroidDocument(request: DocumentOpenRequest, document: OpenedAndroidDocument): Promise<void>
}

// The breadcrumb is a label for Recents. Only the provider's id selects the file.
function withFolderHint(document: RoutedDocument, folderPath?: string) {
  return folderPath ? { ...document, pathHint: `${folderPath}/${document.displayName}` } : document
}

export function useDocumentLocations({
  currentScreen,
  homeNotice,
  androidMarkdownSettings,
  documentSession,
  acceptAndroidDocument,
}: LocationOptions) {
  const auth = createCloudAuthFlow()
  const androidDocumentLog = createLogger('android-document')

  async function openFileFromLocations() {
    cancelGoogleDrivePick()
    const request = documentSession.beginOpen()
    homeNotice.value = null
    const result = await openAndroidMarkdownDocumentWorkflow({
      openAndroidMarkdownDocument: () => openAndroidMarkdownDocument(androidMarkdownSettings.value),
      getAndroidDocumentErrorCode,
      getAndroidDocumentUserMessage,
      logger: androidDocumentLog,
    })

    if (!request.isCurrent()) return
    if (result.kind === 'opened') {
      await acceptAndroidDocument(request, result.document)
    } else if (result.kind === 'failed') {
      homeNotice.value = result.homeNotice
      currentScreen.value = 'home'
    }
  }

  // --- Open locations + cloud providers (#185) ---

  function account(provider: 'onedrive' | 'googledrive') {
    const state = ref<CloudAccountState | null>(null)
    let generation = 0

    async function refresh() {
      const request = ++generation
      let next: CloudAccountState = { connected: false, available: false, accountName: null, accountSession: null }
      try {
        if (isCloudDocumentAccessAvailable()) next = await getCloudAccountState(provider)
      } catch (error) {
        androidDocumentLog.warn('cloud account state unavailable', { provider, error })
      }
      if (request === generation) state.value = next
    }

    function setLogin(result: CloudAuthEvent | null) {
      generation++
      state.value = {
        available: true,
        connected: !!result?.accountSession,
        accountSession: result?.accountSession ?? null,
        accountName: result?.accountName ?? null,
      }
    }

    return { state, refresh, setLogin }
  }

  const oneDrive = account('onedrive')
  const googleDrive = account('googledrive')
  const oneDriveAccountState = oneDrive.state
  const googleDriveAccountState = googleDrive.state
  const cloudConnecting = ref<'browser' | 'completing' | null>(null)
  const cloudBrowserLoading = ref(false)
  const cloudBrowserError = ref<string | null>(null)
  const cloudBrowserEntries = ref<CloudFolderEntry[]>([])
  const cloudBrowserPath = ref<{ id: string; name: string }[]>([])
  const oneDriveFolderPath = computed(() => cloudBrowserPath.value.map(folder => folder.name).join('/'))
  const cloudOpeningFileId = ref<string | null>(null)

  function showOpenLocations() {
    homeNotice.value = null
    openLocationsNotice.value = null
    currentScreen.value = 'open-locations'
    void oneDrive.refresh()
    void googleDrive.refresh()
  }

  // Guards stale async listings: only the newest request may touch the UI
  // (Back during a slow folder load fires a competing root request, and the
  // two can complete in either order).
  let cloudBrowserRequestGeneration = 0

  watch(currentScreen, (_, previous) => {
    if (previous === 'open-locations') cancelGoogleDrivePick()
    if (previous === 'cloud-browser') {
      cloudBrowserRequestGeneration++
      auth.cancel()
      cloudConnecting.value = null
      cloudOpeningFileId.value = null
    }
  }, { flush: 'sync' })

  function reportOneDriveFailure(error: unknown) {
    const code = getAndroidDocumentErrorCode(error)
    if (code === 'CLOUD_AUTH_EXPIRED' || code === 'CLOUD_NOT_CONNECTED' || code === 'CLOUD_ACCOUNT_CHANGED') {
      // A directory id from the previous login cannot be a destination after reauthorization.
      cloudBrowserPath.value = []
      oneDrive.setLogin(null)
    }
    cloudBrowserEntries.value = []
    cloudBrowserError.value = getAndroidDocumentUserMessage(error)
    androidDocumentLog.warn('OneDrive request failed', { code })
  }

  async function loadCloudFolder() {
    if (!cloudBrowserSaveModeActive.value) documentSession.invalidate()
    cloudOpeningFileId.value = null
    const generation = ++cloudBrowserRequestGeneration
    const folderId = cloudBrowserPath.value.at(-1)?.id
    cloudBrowserLoading.value = true
    cloudBrowserError.value = null
    refocusOneDriveSaveDialog()
    try {
      const session = oneDriveAccountState.value?.accountSession
      if (!session) return
      const entries = await listCloudFolder('onedrive', session, folderId)
      if (generation !== cloudBrowserRequestGeneration) {
        return
      }
      cloudBrowserEntries.value = entries
    } catch (error) {
      if (generation !== cloudBrowserRequestGeneration) {
        return
      }
      reportOneDriveFailure(error)
    } finally {
      if (generation === cloudBrowserRequestGeneration) {
        cloudBrowserLoading.value = false
      }
    }
  }

  async function showCloudBrowser() {
    currentScreen.value = 'cloud-browser'
    cloudBrowserPath.value = []
    cloudBrowserEntries.value = []
    cloudBrowserError.value = null
    // Wait for the account state when it has not resolved yet, so a signed-in
    // user entering quickly is not stranded on an empty, never-loaded list.
    if (oneDriveAccountState.value === null) {
      const generation = ++cloudBrowserRequestGeneration
      await oneDrive.refresh()
      if (generation !== cloudBrowserRequestGeneration) return
    }
    if (oneDriveAccountState.value?.connected) {
      void loadCloudFolder()
    }
  }

  async function connectOneDrive() {
    if (cloudConnecting.value !== null) {
      return
    }
    const generation = ++cloudBrowserRequestGeneration
    cloudConnecting.value = 'browser'
    cloudBrowserError.value = null
    refocusOneDriveSaveDialog()
    try {
      const result = await auth.connect('onedrive', 'document', () => {
        cloudConnecting.value = 'completing'
      })
      if (!result || generation !== cloudBrowserRequestGeneration) return
      oneDrive.setLogin(result)
      cloudConnecting.value = null
      void loadCloudFolder()
    } catch (error) {
      if (generation === cloudBrowserRequestGeneration) {
        cloudBrowserError.value = getAndroidDocumentUserMessage(error)
      }
    } finally {
      if (generation === cloudBrowserRequestGeneration) cloudConnecting.value = null
    }
  }

  async function disconnectOneDrive() {
    const session = oneDriveAccountState.value?.accountSession
    if (!session) return
    documentSession.invalidate()
    cancelGoogleDrivePick()
    cloudOpeningFileId.value = null
    cloudBrowserRequestGeneration++
    cloudBrowserEntries.value = []
    cloudBrowserPath.value = []
    cloudBrowserError.value = null
    oneDriveAccountState.value = null
    try {
      await disconnectCloudAccount('onedrive', session)
    } catch (error) {
      androidDocumentLog.warn('OneDrive disconnect failed', { error })
    }
    await oneDrive.refresh()
  }

  async function handleCloudEntryOpen(entry: CloudFolderEntry) {
    if (entry.isFolder) {
      cloudBrowserPath.value = [...cloudBrowserPath.value, { id: entry.id, name: entry.name }]
      await loadCloudFolder()
      return
    }
    if (cloudBrowserSaveModeActive.value) {
      // Files are inert while choosing a save-as destination folder.
      return
    }

    const request = documentSession.beginOpen()
    cloudOpeningFileId.value = entry.id
    try {
      const session = oneDriveAccountState.value?.accountSession
      if (!session) return
      const folderPath = oneDriveFolderPath.value
      const content = await readCloudDocument('onedrive', entry.id, androidMarkdownSettings.value, session)
      const document = withFolderHint(toOpenedDocumentFromCloud('onedrive', content), folderPath)
      await acceptAndroidDocument(request, document)
    } catch (error) {
      if (!request.isCurrent()) return
      reportOneDriveFailure(error)
    } finally {
      if (request.isCurrent()) cloudOpeningFileId.value = null
    }
  }

  async function cloudBrowserNavigateUp() {
    cloudBrowserPath.value = cloudBrowserPath.value.slice(0, -1)
    await loadCloudFolder()
  }

  // --- Google Drive (in-flow picker: the OAuth page hosts the file picker,
  // picked_file_ids ride the redirect — drive.file cannot browse folders and
  // the Picker cannot run in a session-less WebView) ---

  const googleDriveBusy = ref<'connecting' | 'completing' | 'opening' | null>(null)

  function cancelGoogleDrivePick() {
    auth.cancel()
    googleDriveBusy.value = null
  }

  const openLocationsNotice = ref<string | null>(null)

  // Every pick is one browser round trip (sign-in and picking are the same
  // authorization flow), so connected or not, the row starts the same trip.
  async function handleOpenGoogleDrive() {
    if (googleDriveBusy.value !== null) {
      return
    }
    // Lock BEFORE the first await: a second tap during the account-state
    // refresh would otherwise start a competing browser flow whose fresh
    // OAuth state clobbers the first one's pending record.
    googleDriveBusy.value = 'connecting'
    const request = documentSession.beginOpen()
    openLocationsNotice.value = null
    try {
      if (googleDriveAccountState.value === null) await googleDrive.refresh()
      if (!request.isCurrent() || !googleDriveAccountState.value?.available) return
      const result = await auth.connect('googledrive', 'document', () => {
        googleDriveBusy.value = 'completing'
      })
      if (!request.isCurrent() || !result) return
      googleDrive.setLogin(result)
      const fileId = result.pickedFileIds?.[0]
      if (!fileId) return
      googleDriveBusy.value = 'opening'
      const content = await readCloudDocument(
        'googledrive', fileId, androidMarkdownSettings.value, result.accountSession,
      )
      await acceptAndroidDocument(request, toOpenedDocumentFromCloud('googledrive', content))
    } catch (error) {
      if (!request.isCurrent()) return
      openLocationsNotice.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.error('open Google Drive document failed', { code: getAndroidDocumentErrorCode(error) })
    } finally {
      if (request.isCurrent()) googleDriveBusy.value = null
    }
  }

  async function disconnectGoogleDrive() {
    const session = googleDriveAccountState.value?.accountSession
    if (!session) return
    documentSession.invalidate()
    cancelGoogleDrivePick()
    openLocationsNotice.value = null
    googleDriveAccountState.value = null
    try {
      await disconnectCloudAccount('googledrive', session)
    } catch (error) {
      androidDocumentLog.warn('Google Drive disconnect failed', { error })
    }
    await googleDrive.refresh()
  }

  // --- Save-as destinations (#185): the draft save and save-copy flows get
  // their create function from here — a full-screen destination page (the
  // Open page in save mode) routes to the SAF creator, an in-app OneDrive
  // folder pick, or a Drive folder browser trip.

  let saveDestinationResolver:
    | ((choice: 'device' | 'onedrive' | 'googledrive' | null) => void)
    | null = null

  function promptSaveDestination(): Promise<'device' | 'onedrive' | 'googledrive' | null> {
    return new Promise(resolve => {
      documentSession.invalidate()
      saveDestinationResolver = choice => {
        saveDestinationResolver = null
        resolve(choice)
      }
      currentScreen.value = 'save-locations'
      void oneDrive.refresh()
      void googleDrive.refresh()
    })
  }

  function chooseSaveDestination(choice: 'device' | 'onedrive' | 'googledrive' | null) {
    saveDestinationResolver?.(choice)
  }

  type CloudSaveName = { name: string; myDrive: boolean }
  const cloudNameProvider = ref<'onedrive' | 'googledrive' | null>(null)
  const cloudNameSuggested = ref('')
  let cloudNameResolver: ((choice: CloudSaveName | null) => void) | null = null

  function promptCloudDocumentName(
    suggestedName: string,
    provider: 'onedrive' | 'googledrive',
  ): Promise<CloudSaveName | null> {
    return new Promise(resolve => {
      cloudNameResolver = choice => {
        cloudNameResolver = null
        cloudNameProvider.value = null
        resolve(choice)
      }
      cloudNameSuggested.value = suggestedName
      cloudNameProvider.value = provider
    })
  }

  function resolveCloudDocumentName(name: string | null, myDrive = false) {
    cloudNameResolver?.(name === null ? null : { name, myDrive })
  }

  const cloudBrowserSaveModeActive = ref(false)
  type CloudFolder = { folderId: string; accountSession: string; folderPath?: string }
  let oneDriveSaveFolderResolver: ((folder: CloudFolder | null) => void) | null = null

  function pickOneDriveSaveFolder(): Promise<CloudFolder | null> {
    return new Promise(resolve => {
      oneDriveSaveFolderResolver = folder => {
        oneDriveSaveFolderResolver = null
        // Keep the editor covered until the upload settles.
        resolve(folder)
      }
      cloudBrowserSaveModeActive.value = true
      void showCloudBrowser()
    })
  }

  function handleCloudSaveHere() {
    const session = oneDriveAccountState.value?.accountSession
    if (!session || cloudBrowserLoading.value || cloudBrowserError.value) return
    oneDriveSaveFolderResolver?.({
      folderId: cloudBrowserPath.value.at(-1)?.id ?? '',
      folderPath: oneDriveFolderPath.value,
      accountSession: session,
    })
  }

  function cancelOneDriveSaveFolderPick() {
    oneDriveSaveFolderResolver?.(null)
  }

  const googleDriveSaveMode = ref<'root' | 'folder' | null>(null)

  async function pickGoogleDriveSaveFolder(myDrive: boolean): Promise<CloudFolder | null> {
    const session = googleDriveAccountState.value?.accountSession
    if (myDrive && session) return { folderId: '', accountSession: session }

    const mode = myDrive ? 'root' : 'folder'
    googleDriveSaveMode.value = mode
    try {
      const result = await auth.connect('googledrive', mode)
      if (!result) return null
      googleDrive.setLogin(result)
      const folderId = myDrive ? '' : result.pickedFileIds?.[0]
      return folderId === undefined ? null : { folderId, accountSession: result.accountSession }
    } finally {
      googleDriveSaveMode.value = null
    }
  }

  function cancelGoogleDriveSaveFolderPick() {
    auth.cancel()
  }

  const googleDrivePickOverlay = useTemplateRef<HTMLElement>('googleDrivePickOverlay')
  const { onModalKeydown: onGoogleDrivePickOverlayKeydown } = useModalFocus({
    root: googleDrivePickOverlay,
    onEscape: cancelGoogleDriveSaveFolderPick,
  })

  /** Set while the routed cloud create is in flight; locks the whole UI. */
  const cloudSaveInProgress = ref<'onedrive' | 'googledrive' | null>(null)
  const cloudSaveOverlay = useTemplateRef<HTMLElement>('cloudSaveOverlay')
  const { onModalKeydown: onCloudSaveOverlayKeydown } = useModalFocus({ root: cloudSaveOverlay })

  // The save-as screens cover the still-mounted editor; each takes the
  // modal focus scope so the editor leaves the accessibility tree and the
  // Tab order (inert + aria-hidden) and focus enters the page. Separate
  // instances per screen keep the background-isolation counters balanced
  // across the destination-page → folder-browser hop.
  const saveDestinationScreen = useTemplateRef<HTMLElement>('saveDestinationScreen')
  const { onModalKeydown: onSaveDestinationScreenKeydown } = useModalFocus({
    root: saveDestinationScreen,
    initialFocus: () => saveDestinationScreen.value,
    onEscape: () => chooseSaveDestination(null),
  })
  const oneDriveSaveScreen = useTemplateRef<HTMLElement>('oneDriveSaveScreen')
  const { onModalKeydown: onOneDriveSaveScreenKeydown } = useModalFocus({
    root: oneDriveSaveScreen,
    initialFocus: () => oneDriveSaveScreen.value,
    onEscape: cancelOneDriveSaveFolderPick,
  })

  /**
   * Re-anchor focus on the OneDrive save dialog after a re-render removes
   * the control that held it — folder navigation and retry swap the entry
   * list for the loading state, and starting a sign-in disables its button.
   * Focus falling to body would leave the aria-modal dialog, and anchoring
   * on the labelled root makes the new folder title the announced name.
   */
  function refocusOneDriveSaveDialog() {
    if (!cloudBrowserSaveModeActive.value) {
      return
    }
    void nextTick(() => {
      oneDriveSaveScreen.value?.focus({ preventScroll: true })
    })
  }

  /**
   * The create function injected into the persistence workflows: same
   * contract as the SAF creator, with the destination chosen first on a
   * full-screen page (the Open page in save mode). Backing out at any step
   * reads as a cancel, which the workflows already handle; the editor
   * screen is restored whichever way the flow ends.
   */
  async function createMarkdownDocumentAtChosenDestination(
    markdown: string,
    suggestedName: string,
    options: { encoding: MarkdownEncoding; writeBom: boolean },
  ) {
    const session = documentSession.id
    try {
      const destination = await promptSaveDestination()
      if (destination === null) {
        return { canceled: true as const }
      }
      if (destination === 'device') {
        return await createAndroidMarkdownDocument(markdown, suggestedName, options)
      }
      const choice = await promptCloudDocumentName(suggestedName, destination)
      if (choice === null) {
        return { canceled: true as const }
      }
      const { name, myDrive } = choice
      const folder =
        destination === 'onedrive'
          ? await pickOneDriveSaveFolder()
          : await pickGoogleDriveSaveFolder(myDrive)
      if (folder === null || documentSession.id !== session) {
        return { canceled: true as const }
      }
      cloudSaveInProgress.value = destination
      const document = await createRoutedCloudDocument(destination, folder.folderId, name, markdown, {
        ...options, accountSession: folder.accountSession,
      })
      return withFolderHint(document, folder.folderPath)
    } finally {
      cloudSaveInProgress.value = null
      cloudBrowserSaveModeActive.value = false
      if (documentSession.id === session) currentScreen.value = 'editor'
    }
  }

  onBeforeUnmount(() => {
    auth.cancel()
    chooseSaveDestination(null)
    resolveCloudDocumentName(null)
    cancelOneDriveSaveFolderPick()
  })

  return {
    oneDriveAccountState,
    cloudConnecting,
    cloudBrowserLoading,
    cloudBrowserError: computed(() => cloudBrowserError.value && translateKnownText(cloudBrowserError.value)),
    cloudBrowserEntries,
    cloudBrowserPath,
    cloudOpeningFileId,
    googleDriveAccountState,
    googleDriveBusy,
    openLocationsNotice: computed(() => openLocationsNotice.value && translateKnownText(openLocationsNotice.value)),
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
  }
}
