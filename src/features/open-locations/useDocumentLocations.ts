import { nextTick, onBeforeUnmount, ref, useTemplateRef, watch, type Ref } from 'vue'
import {
  createAndroidMarkdownDocument,
  getAndroidDocumentErrorCode,
  getAndroidDocumentUserMessage,
  openAndroidMarkdownDocument,
  type OpenedAndroidDocument,
} from '../../lib/androidDocuments'
import {
  addCloudAuthListener,
  addCloudAuthPendingListener,
  connectCloudAccount,
  disconnectCloudAccount,
  getCloudAccountState,
  isCloudDocumentAccessAvailable,
  listCloudFolder,
  readCloudDocument,
  type CloudAccountState,
  type CloudFolderEntry,
} from '../../lib/cloudDocuments'
import type { AppScreen } from '../../lib/appExitDecisions'
import { createLogger } from '../../lib/logger'
import { useModalFocus } from '../../lib/modalFocus'
import { openAndroidMarkdownDocumentWorkflow } from '../android-documents/androidDocumentOpenWorkflow'
import { createRoutedCloudDocument, toOpenedDocumentFromCloud } from '../cloud-documents/cloudDocumentBridge'
import type { createDocumentSession, DocumentOpenRequest } from '../document-session/documentSession'
import type { AndroidMarkdownSettings, MarkdownEncoding } from '../settings/advancedSettings'

interface LocationOptions {
  currentScreen: Ref<AppScreen>
  homeNotice: Ref<string | null>
  androidMarkdownSettings: Ref<AndroidMarkdownSettings>
  documentSession: ReturnType<typeof createDocumentSession>
  acceptAndroidDocument(request: DocumentOpenRequest, document: OpenedAndroidDocument): Promise<void>
}

export function useDocumentLocations({
  currentScreen,
  homeNotice,
  androidMarkdownSettings,
  documentSession,
  acceptAndroidDocument,
}: LocationOptions) {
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
      let next: CloudAccountState = { connected: false, available: false, accountName: null }
      try {
        if (isCloudDocumentAccessAvailable()) next = await getCloudAccountState(provider)
      } catch (error) {
        androidDocumentLog.warn('cloud account state unavailable', { provider, error })
      }
      if (request === generation) state.value = next
    }

    return { state, refresh }
  }

  const { state: oneDriveAccountState, refresh: refreshOneDriveAccountState } = account('onedrive')
  const { state: googleDriveAccountState, refresh: refreshGoogleDriveAccountState } = account('googledrive')
  // 'browser' = waiting for the sign-in browser (clearable when the app
  // merely becomes visible again — the user backed out); 'completing' = the
  // redirect landed and the token exchange is running (only the auth event
  // may clear it, or the sign-in button revives mid-exchange).
  const cloudConnecting = ref<'browser' | 'completing' | null>(null)
  const cloudBrowserLoading = ref(false)
  const cloudBrowserError = ref<string | null>(null)
  const cloudBrowserEntries = ref<CloudFolderEntry[]>([])
  const cloudBrowserPath = ref<{ id: string; name: string }[]>([])
  const cloudOpeningFileId = ref<string | null>(null)

  function showOpenLocations() {
    homeNotice.value = null
    openLocationsNotice.value = null
    currentScreen.value = 'open-locations'
    void refreshOneDriveAccountState()
    void refreshGoogleDriveAccountState()
  }

  // Guards stale async listings: only the newest request may touch the UI
  // (Back during a slow folder load fires a competing root request, and the
  // two can complete in either order).
  let cloudBrowserRequestGeneration = 0
  let pendingOneDriveSignIn: number | null = null

  watch(currentScreen, (_, previous) => {
    if (previous === 'open-locations') cancelGoogleDrivePick()
    if (previous === 'cloud-browser') {
      cloudBrowserRequestGeneration++
      pendingOneDriveSignIn = null
      cloudConnecting.value = null
      cloudOpeningFileId.value = null
    }
  }, { flush: 'sync' })

  async function loadCloudFolder() {
    if (!cloudBrowserSaveModeActive.value) documentSession.invalidate()
    cloudOpeningFileId.value = null
    const generation = ++cloudBrowserRequestGeneration
    const folderId = cloudBrowserPath.value.at(-1)?.id
    cloudBrowserLoading.value = true
    cloudBrowserError.value = null
    refocusOneDriveSaveDialog()
    try {
      const entries = await listCloudFolder('onedrive', folderId)
      if (generation !== cloudBrowserRequestGeneration) {
        return
      }
      cloudBrowserEntries.value = entries
    } catch (error) {
      if (generation !== cloudBrowserRequestGeneration) {
        return
      }
      cloudBrowserEntries.value = []
      cloudBrowserError.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.warn('OneDrive folder listing failed', { error })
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
      await refreshOneDriveAccountState()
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
    pendingOneDriveSignIn = generation
    cloudConnecting.value = 'browser'
    cloudBrowserError.value = null
    // The sign-in button disables itself, dropping any focus it held.
    refocusOneDriveSaveDialog()
    try {
      await connectCloudAccount('onedrive')
      // Completion arrives through the cloudAuthCompleted listener once the
      // browser redirects back.
    } catch (error) {
      if (pendingOneDriveSignIn !== generation) return
      pendingOneDriveSignIn = null
      cloudConnecting.value = null
      cloudBrowserError.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.warn('OneDrive connect failed to start', { error })
    }
  }

  async function disconnectOneDrive() {
    documentSession.invalidate()
    cancelGoogleDrivePick()
    pendingOneDriveSignIn = null
    cloudOpeningFileId.value = null
    cloudBrowserRequestGeneration++
    cloudBrowserEntries.value = []
    cloudBrowserPath.value = []
    cloudBrowserError.value = null
    oneDriveAccountState.value = null
    try {
      await disconnectCloudAccount('onedrive')
    } catch (error) {
      androidDocumentLog.warn('OneDrive disconnect failed', { error })
    }
    await refreshOneDriveAccountState()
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
      const content = await readCloudDocument('onedrive', entry.id, androidMarkdownSettings.value)
      await acceptAndroidDocument(request, toOpenedDocumentFromCloud('onedrive', content))
    } catch (error) {
      if (!request.isCurrent()) return
      cloudBrowserError.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.error('open OneDrive document failed', { fileId: entry.id, error })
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

  // 'connecting' = browser trip (visibility-clearable, see above);
  // 'completing' = redirect landed, exchange running; 'opening' = reading
  // the picked document.
  const googleDriveBusy = ref<'connecting' | 'completing' | 'opening' | null>(null)

  // The auth event consumes the pick once. The download retains the original
  // request, so it cannot acquire a newer trip's ownership.
  let pendingGooglePick: DocumentOpenRequest | null = null

  function cancelGoogleDrivePick() {
    pendingGooglePick = null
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
    pendingGooglePick = request
    openLocationsNotice.value = null
    try {
      if (googleDriveAccountState.value === null) {
        await refreshGoogleDriveAccountState()
      }
      if (!request.isCurrent()) return
      if (!googleDriveAccountState.value?.available) {
        cancelGoogleDrivePick()
        return
      }
      await connectCloudAccount('googledrive')
      // Completion arrives through the cloudAuthCompleted listener once the
      // browser redirects back, carrying the picked file ids.
    } catch (error) {
      if (pendingGooglePick !== request || !request.isCurrent()) return
      cancelGoogleDrivePick()
      openLocationsNotice.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.warn('Google Drive pick failed to start', { error })
    }
  }

  async function openPickedGoogleDriveDocument(request: DocumentOpenRequest, fileId: string) {
    googleDriveBusy.value = 'opening'
    try {
      const content = await readCloudDocument('googledrive', fileId, androidMarkdownSettings.value)
      await acceptAndroidDocument(request, toOpenedDocumentFromCloud('googledrive', content))
    } catch (error) {
      if (!request.isCurrent()) return
      openLocationsNotice.value = getAndroidDocumentUserMessage(error)
      androidDocumentLog.error('open Google Drive document failed', { fileId, error })
    } finally {
      if (request.isCurrent()) googleDriveBusy.value = null
    }
  }

  async function disconnectGoogleDrive() {
    documentSession.invalidate()
    cancelGoogleDrivePick()
    openLocationsNotice.value = null
    googleDriveAccountState.value = null
    try {
      await disconnectCloudAccount('googledrive')
    } catch (error) {
      androidDocumentLog.warn('Google Drive disconnect failed', { error })
    }
    await refreshGoogleDriveAccountState()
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
      void refreshOneDriveAccountState()
      void refreshGoogleDriveAccountState()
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
  let oneDriveSaveFolderResolver: ((folderId: string | null) => void) | null = null

  function pickOneDriveSaveFolder(): Promise<string | null> {
    return new Promise(resolve => {
      oneDriveSaveFolderResolver = folderId => {
        oneDriveSaveFolderResolver = null
        // Save mode stays on through the create that follows — dropping it
        // here would hand the browser back its file rows and sign-out while
        // the upload still runs. The orchestrator's finally clears it and
        // restores the screen.
        resolve(folderId)
      }
      cloudBrowserSaveModeActive.value = true
      cloudBrowserPath.value = []
      cloudBrowserEntries.value = []
      cloudBrowserError.value = null
      currentScreen.value = 'cloud-browser'
      void loadCloudFolder()
    })
  }

  function handleCloudSaveHere() {
    // Empty id = the drive root.
    oneDriveSaveFolderResolver?.(cloudBrowserPath.value.at(-1)?.id ?? '')
  }

  function cancelOneDriveSaveFolderPick() {
    oneDriveSaveFolderResolver?.(null)
  }

  const googleDriveSaveMode = ref<'root' | 'folder' | null>(null)
  let googleDriveSaveFolderResolver: ((folderId: string | null) => void) | null = null

  function pickGoogleDriveSaveFolder(myDrive: boolean): Promise<string | null> {
    if (myDrive && googleDriveAccountState.value?.connected) {
      return Promise.resolve('')
    }
    return new Promise((resolve, reject) => {
      const pickMode = myDrive ? 'root' : 'folder'
      const finish = (folderId: string | null) => {
        googleDriveSaveFolderResolver = null
        googleDriveSaveMode.value = null
        resolve(folderId)
      }
      googleDriveSaveFolderResolver = finish
      googleDriveSaveMode.value = pickMode
      connectCloudAccount('googledrive', { pickMode }).catch(error => {
        if (googleDriveSaveFolderResolver === finish) {
          googleDriveSaveFolderResolver = null
          googleDriveSaveMode.value = null
          reject(error)
        }
      })
    })
  }

  function cancelGoogleDriveSaveFolderPick() {
    googleDriveSaveFolderResolver?.(null)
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
  })
  const oneDriveSaveScreen = useTemplateRef<HTMLElement>('oneDriveSaveScreen')
  const { onModalKeydown: onOneDriveSaveScreenKeydown } = useModalFocus({
    root: oneDriveSaveScreen,
    initialFocus: () => oneDriveSaveScreen.value,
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
      const folderId =
        destination === 'onedrive'
          ? await pickOneDriveSaveFolder()
          : await pickGoogleDriveSaveFolder(myDrive)
      if (folderId === null) {
        return { canceled: true as const }
      }
      cloudSaveInProgress.value = destination
      return await createRoutedCloudDocument(destination, folderId, name, markdown, options)
    } finally {
      cloudSaveInProgress.value = null
      cloudBrowserSaveModeActive.value = false
      if (documentSession.id === session) currentScreen.value = 'editor'
    }
  }

  let removeAuthListeners: (() => void) | undefined
  onBeforeUnmount(() => removeAuthListeners?.())

  function installCloudAuthListener() {
    if (!isCloudDocumentAccessAvailable()) {
      return
    }
    // Backing out of the sign-in browser produces no redirect and therefore
    // no auth event; returning to a visible app with `connecting` still set
    // means exactly that. Reset so the button recovers — a redirect that DID
    // land completes asynchronously and wins via the auth event below.
    function onVisibilityChange() {
      if (document.visibilityState !== 'visible') {
        return
      }
      // Only the browser-wait phase may be cleared here: with no redirect
      // there will never be an auth event, so visibility is the only signal
      // the user backed out. The 'completing' phase belongs to the pending/
      // completed events below — a landed redirect flips visibility too, and
      // clearing it would revive the sign-in mid-exchange (Codex round 2).
      if (cloudConnecting.value === 'browser') {
        cloudConnecting.value = null
        void refreshOneDriveAccountState()
      }
      if (googleDriveBusy.value === 'connecting') {
        googleDriveBusy.value = null
        void refreshGoogleDriveAccountState()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    // The redirect landed and the token exchange started: lock the sign-in
    // controls until the completed event reports the outcome.
    const pending = addCloudAuthPendingListener(event => {
      if (event.provider === 'googledrive') {
        // A save-folder trip has its own modal overlay; the Open-page row
        // state machine only tracks document-pick trips.
        if (googleDriveSaveFolderResolver !== null) {
          return
        }
        if (pendingGooglePick?.isCurrent()) {
          googleDriveBusy.value = 'completing'
        }
        return
      }
      if (event.provider === 'onedrive' && pendingOneDriveSignIn !== null) {
        cloudConnecting.value = 'completing'
      }
    })
    const completed = addCloudAuthListener(event => {
      if (event.provider === 'googledrive') {
        // Save-as folder trips resolve their own promise; nothing here may
        // fall through to the document-open handling below.
        if (googleDriveSaveFolderResolver !== null) {
          const resolveFolder = googleDriveSaveFolderResolver
          if (event.connected) {
            void refreshGoogleDriveAccountState()
            resolveFolder(googleDriveSaveMode.value === 'root' ? '' : event.pickedFileIds?.[0] ?? null)
          } else {
            androidDocumentLog.warn('Google Drive folder pick did not complete', {
              errorCode: event.errorCode,
            })
            resolveFolder(null)
          }
          return
        }
        const request = pendingGooglePick
        if (!request?.isCurrent()) return
        pendingGooglePick = null
        if (event.connected) {
          void refreshGoogleDriveAccountState()
          const fileId = event.pickedFileIds?.[0]
          if (fileId) void openPickedGoogleDriveDocument(request, fileId)
          else googleDriveBusy.value = null
          return
        }
        googleDriveBusy.value = null
        if (event.errorCode !== 'CLOUD_AUTH_CANCELED') {
          openLocationsNotice.value = event.message ?? 'The Google Drive sign-in failed'
        }
        androidDocumentLog.warn('Google Drive sign-in did not complete', {
          errorCode: event.errorCode,
        })
        return
      }
      const generation = pendingOneDriveSignIn
      if (event.provider !== 'onedrive' || generation === null) return
      pendingOneDriveSignIn = null
      if (event.connected) {
        // Unlock only after the account state reflects the connection: the
        // native exchange gate is already released, so an early unlock would
        // let a second sign-in start in the refresh window.
        void refreshOneDriveAccountState().then(() => {
          if (cloudBrowserRequestGeneration !== generation) return
          cloudConnecting.value = null
          if (currentScreen.value === 'cloud-browser') {
            void loadCloudFolder()
          }
        })
        return
      }
      cloudConnecting.value = null
      if (event.errorCode !== 'CLOUD_AUTH_CANCELED') {
        cloudBrowserError.value = event.message ?? 'OneDrive sign-in failed'
      }
      androidDocumentLog.warn('OneDrive sign-in did not complete', {
        errorCode: event.errorCode,
      })
    })
    removeAuthListeners = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void pending.then(handle => handle.remove())
      void completed.then(handle => handle.remove())
    }
  }

  return {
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
    installCloudAuthListener,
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
