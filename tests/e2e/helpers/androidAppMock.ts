import type { Locator, Page } from '@playwright/test'

export interface MockCapacitorWindow {
  androidBridge?: unknown
  __emitCapacitorAppBackButton?: () => void
  __emitCapacitorAppPause?: () => void
  __emitCapacitorAppStateChange?: (isActive: boolean) => void
  __emitAndroidOpenWithDocument?: (event: MockAndroidOpenWithEvent) => void
  __emitAndroidShareDocument?: (event: MockAndroidShareEvent) => void
  __lastAndroidShareOptions?: Record<string, unknown>
  __lastAndroidPdfHtml?: string
  __sharedPng?: string
  __emitAndroidSelectionContextRequest?: () => void
  __emitAndroidImeVisibility?: (visible: boolean) => void
  __appListenerCount?: (eventName: string) => number
  __androidDocumentListenerCount?: (eventName: string) => number
  __androidSelectionListenerCount?: (eventName: string) => number
  __lastAndroidCreateOptions?: Record<string, unknown>
  __googleDrivePickMode?: unknown
  __cloudRequestId?: string
  __cloudAuthPending?: (event: unknown) => void
  __googleDriveAuthComplete?: (event: unknown) => void
  __cloudCreateOptions?: Record<string, unknown>
  Capacitor?: {
    PluginHeaders?: Array<{
      name: string
      methods: Array<{ name: string; rtype: string }>
    }>
    nativeCallback?: (
      pluginName: string,
      methodName: string,
      options: Record<string, unknown>,
      callback?: (data: unknown) => void,
    ) => Promise<string>
    nativePromise?: (
      pluginName: string,
      methodName: string,
      options?: Record<string, unknown>,
    ) => Promise<unknown>
  }
}

export interface MockAndroidOpenWithEvent {
  document?: {
    sourceUri: string
    displayName: string
    providerName?: string
    pathHint?: string
    mimeType?: string
    markdown: string
    canWrite?: boolean
    persisted?: boolean
  }
  errorCode?: string
  message?: string
}

export interface MockAndroidDocument {
  sourceUri: string
  displayName: string
  markdown: string
  canWrite?: boolean
  createResult?: {
    sourceUri: string
    displayName: string
    canWrite?: boolean
    persisted?: boolean
  }
  createError?: {
    code: string
    message: string
  }
  readError?: {
    code: string
    message: string
  }
  writeError?: {
    code: string
    message: string
  }
  renameResult?: {
    sourceUri: string
    displayName: string
    canWrite?: boolean
    persisted?: boolean
  }
}

export interface MockOneDriveCloud {
  accountName: string
  /** Folder listings keyed by folder id; '' is the drive root. */
  folders: Record<string, Array<{ id: string; name: string; isFolder: boolean }>>
}

interface MockAndroidShareEvent {
  document?: {
    sourceUri: string | null
    displayName: string
    providerName?: string
    pathHint?: string
    mimeType?: string
    markdown: string
    canWrite?: boolean
    persisted?: boolean
    shareKind?: 'text' | 'stream'
  }
  errorCode?: string
  message?: string
}

interface MockAndroidAppOptions {
  pendingOpenWithEvent?: MockAndroidOpenWithEvent
  pendingShareEvent?: MockAndroidShareEvent
  /** Presence installs a connected CloudDocuments mock for OneDrive. */
  oneDriveCloud?: MockOneDriveCloud
  googleDriveCloud?: { connected: boolean }
  /** Initial authoritative WindowInsets IME state; null means not known yet. */
  imeVisible?: boolean | null
}

export async function longPress(page: Page, target: Locator) {
  // A preceding deletion can still be moving the next row.
  await target.tap({ trial: true })
  const box = await target.boundingBox()
  if (!box) {
    throw new Error('Long-press target is not visible')
  }

  const client = await page.context().newCDPSession(page)
  const touchPoint = {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  }
  try {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [touchPoint],
    })
    try {
      await page.getByTestId('home-selection-bar').waitFor({ state: 'visible' })
    } finally {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      })
    }
  } finally {
    await client.detach()
  }
}

export async function installAndroidAppMock(
  page: Page,
  androidDocument?: MockAndroidDocument,
  options: MockAndroidAppOptions = {},
) {
  await page.addInitScript(({ documentMock, mockOptions }) => {
    const win = window as unknown as MockCapacitorWindow
    const appListeners = new Map<string, Array<(data: unknown) => void>>()
    const androidDocumentListeners = new Map<string, Array<(data: unknown) => void>>()
    const androidSelectionListeners = new Map<string, Array<(data: unknown) => void>>()
    let pendingOpenWithEvent = mockOptions.pendingOpenWithEvent ?? null
    let pendingShareEvent = mockOptions.pendingShareEvent ?? null
    const emitAppEvent = (eventName: string, data: unknown) => {
      for (const listener of appListeners.get(eventName) ?? []) {
        listener(data)
      }
    }
    const emitAndroidDocumentEvent = (eventName: string, data: unknown) => {
      for (const listener of androidDocumentListeners.get(eventName) ?? []) {
        listener(data)
      }
    }
    const emitAndroidSelectionEvent = (eventName: string, data: unknown) => {
      for (const listener of androidSelectionListeners.get(eventName) ?? []) {
        listener(data)
      }
    }

    win.androidBridge = {}
    win.__emitCapacitorAppBackButton = () => {
      emitAppEvent('backButton', { canGoBack: false })
    }
    win.__emitCapacitorAppPause = () => {
      emitAppEvent('pause', undefined)
    }
    win.__emitCapacitorAppStateChange = (isActive: boolean) => {
      emitAppEvent('appStateChange', { isActive })
    }
    win.__emitAndroidOpenWithDocument = (event: MockAndroidOpenWithEvent) => {
      emitAndroidDocumentEvent('openWithDocument', event)
    }
    win.__emitAndroidShareDocument = event => emitAndroidDocumentEvent('shareDocument', event)
    // Simulates MainActivity.notifySelectionContextRequest: the suppressed
    // native floating ActionMode started (long-press / double-tap select).
    win.__emitAndroidSelectionContextRequest = () => {
      emitAndroidSelectionEvent('selectionContextRequest', {})
    }
    win.__emitAndroidImeVisibility = (visible: boolean) => {
      emitAndroidSelectionEvent('imeVisibilityChanged', { visible })
    }
    win.__appListenerCount = (eventName: string) => appListeners.get(eventName)?.length ?? 0
    win.__androidDocumentListenerCount = (eventName: string) =>
      androidDocumentListeners.get(eventName)?.length ?? 0
    win.__androidSelectionListenerCount = (eventName: string) =>
      androidSelectionListeners.get(eventName)?.length ?? 0
    win.Capacitor = {
      ...(win.Capacitor ?? {}),
      PluginHeaders: [
        ...((win.Capacitor?.PluginHeaders ?? []).filter(header => header.name !== 'App')),
        {
          name: 'App',
          methods: [
            { name: 'addListener', rtype: 'callback' },
            { name: 'removeListener', rtype: 'promise' },
            { name: 'exitApp', rtype: 'promise' },
          ],
        },
        {
          name: 'AndroidDocuments',
          methods: [
            { name: 'addListener', rtype: 'callback' },
            { name: 'removeListener', rtype: 'promise' },
            { name: 'configureMarkdownSettings', rtype: 'promise' },
            { name: 'cleanupDocumentGrants', rtype: 'promise' },
            { name: 'getImportedImageDirectory', rtype: 'promise' },
            { name: 'shareMarkdownDocument', rtype: 'promise' },
            { name: 'shareMarkdownDocuments', rtype: 'promise' },
            { name: 'exportMarkdownPdf', rtype: 'promise' },
            { name: 'sharePng', rtype: 'promise' },
            { name: 'createMarkdownDocument', rtype: 'promise' },
            { name: 'openMarkdownDocument', rtype: 'promise' },
            { name: 'readMarkdownDocument', rtype: 'promise' },
            { name: 'renameMarkdownDocument', rtype: 'promise' },
            { name: 'writeMarkdownDocument', rtype: 'promise' },
          ],
        },
        {
          name: 'AndroidSelection',
          methods: [
            { name: 'addListener', rtype: 'callback' },
            { name: 'removeListener', rtype: 'promise' },
            { name: 'setEditorSelectionActionModeSuppressed', rtype: 'promise' },
            { name: 'getEditorSelectionActionModeState', rtype: 'promise' },
            { name: 'finishEditorSelectionActionMode', rtype: 'promise' },
            { name: 'performNativeSelectAll', rtype: 'promise' },
            { name: 'readClipboardText', rtype: 'promise' },
            { name: 'writeClipboardText', rtype: 'promise' },
            { name: 'getImeVisibility', rtype: 'promise' },
          ],
        },
        ...(mockOptions.oneDriveCloud || mockOptions.googleDriveCloud
          ? [
              {
                name: 'CloudDocuments',
                methods: [
                  { name: 'addListener', rtype: 'callback' },
                  { name: 'removeListener', rtype: 'promise' },
                  { name: 'getCloudAccountState', rtype: 'promise' },
                  { name: 'connectCloudAccount', rtype: 'promise' },
                  { name: 'cancelCloudAuth', rtype: 'promise' },
                  { name: 'disconnectCloudAccount', rtype: 'promise' },
                  { name: 'listCloudFolder', rtype: 'promise' },
                  { name: 'readCloudDocument', rtype: 'promise' },
                  { name: 'getCloudRenameTarget', rtype: 'promise' },
                  { name: 'renameCloudDocument', rtype: 'promise' },
                  { name: 'writeCloudDocument', rtype: 'promise' },
                  { name: 'createCloudDocument', rtype: 'promise' },
                ],
              },
            ]
          : []),
      ],
      nativeCallback(pluginName, methodName, options, callback) {
        if (pluginName === 'App' && methodName === 'addListener') {
          if (typeof options.eventName === 'string' && callback) {
            const listeners = appListeners.get(options.eventName) ?? []
            listeners.push(callback)
            appListeners.set(options.eventName, listeners)
          }
          return Promise.resolve(`app-listener-${String(options.eventName)}`)
        }

        if (pluginName === 'AndroidSelection' && methodName === 'addListener') {
          if (typeof options.eventName === 'string' && callback) {
            const listeners = androidSelectionListeners.get(options.eventName) ?? []
            listeners.push(callback)
            androidSelectionListeners.set(options.eventName, listeners)
          }
          return Promise.resolve(`android-selection-listener-${String(options.eventName)}`)
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'addListener') {
          if (typeof options.eventName === 'string' && callback) {
            const listeners = androidDocumentListeners.get(options.eventName) ?? []
            listeners.push(callback)
            androidDocumentListeners.set(options.eventName, listeners)
            if (options.eventName === 'shareDocument' && pendingShareEvent) {
              const event = pendingShareEvent
              pendingShareEvent = null
              window.setTimeout(() => callback(event), 0)
            }
            if (options.eventName === 'openWithDocument' && pendingOpenWithEvent) {
              window.setTimeout(() => {
                if (pendingOpenWithEvent) {
                  callback(pendingOpenWithEvent)
                  pendingOpenWithEvent = null
                }
              }, 0)
            }
          }
          return Promise.resolve(`android-documents-listener-${String(options.eventName)}`)
        }

        if (pluginName === 'CloudDocuments' && methodName === 'addListener') {
          if (options.eventName === 'cloudAuthCompleted') win.__googleDriveAuthComplete = callback
          if (options.eventName === 'cloudAuthPending') win.__cloudAuthPending = callback
          return Promise.resolve(`cloud-documents-listener-${String(options.eventName)}`)
        }

        return Promise.reject({
          code: 'UNIMPLEMENTED',
          message: `${pluginName}.${methodName} is not mocked`,
        })
      },
      nativePromise(pluginName, methodName, options = {}) {
        if (pluginName === 'App' && (methodName === 'removeListener' || methodName === 'exitApp')) {
          return Promise.resolve()
        }

        if (pluginName === 'AndroidDocuments') {
          if (methodName === 'removeListener' || methodName === 'configureMarkdownSettings') {
            return Promise.resolve()
          }
          if (methodName === 'cleanupDocumentGrants') {
            return Promise.resolve({ grantCount: 0, releasedGrantCount: 0, failedReleaseCount: 0 })
          }
          if (methodName === 'getImportedImageDirectory') {
            return Promise.resolve({ fileUri: 'file:///data/user/0/io.github.renakoni.marktextandroid/files/images' })
          }
        }

        if (pluginName === 'AndroidSelection') {
          if (methodName === 'removeListener') {
            return Promise.resolve()
          }

          if (
            methodName === 'setEditorSelectionActionModeSuppressed' ||
            methodName === 'getEditorSelectionActionModeState'
          ) {
            return Promise.resolve({
              suppressed: Boolean(options.suppressed),
              hookInstalled: true,
              suppressedCreateCount: 0,
              suppressedStartCount: 0,
              allowedCreateCount: 0,
              allowedStartCount: 0,
              finishCount: 0,
              nativeEvents: '',
            })
          }

          if (methodName === 'finishEditorSelectionActionMode') {
            return Promise.resolve({ finished: false })
          }

          if (methodName === 'getImeVisibility') {
            return Promise.resolve({
              known: mockOptions.imeVisible !== null && mockOptions.imeVisible !== undefined,
              visible: mockOptions.imeVisible === true,
            })
          }

          // Fall through to Muya's JS select-all: no native ActionMode exists.
          if (methodName === 'performNativeSelectAll') {
            return Promise.resolve({ performed: false })
          }

          // Bridge the mock clipboard onto the page clipboard so the state
          // table can be exercised with real clipboard content.
          if (methodName === 'readClipboardText') {
            return navigator.clipboard.readText().then(
              text => ({ text, available: text.length > 0 }),
              () => ({ text: '', available: false }),
            )
          }

          if (methodName === 'writeClipboardText') {
            const text = typeof options.text === 'string' ? options.text : ''
            return navigator.clipboard.writeText(text).then(
              () => ({ written: true }),
              () => ({ written: false }),
            )
          }
        }

        const oneDriveCloud = mockOptions.oneDriveCloud
        const googleDriveCloud = mockOptions.googleDriveCloud
        if (pluginName === 'CloudDocuments' && (oneDriveCloud || googleDriveCloud)) {
          if (methodName === 'removeListener') {
            return Promise.resolve()
          }

          if (methodName === 'getCloudAccountState') {
            if (options.provider === 'googledrive' && googleDriveCloud) {
              return Promise.resolve({
                ...googleDriveCloud, available: true, accountName: null,
                accountSession: googleDriveCloud.connected ? 'drive-session' : null,
              })
            }
            return options.provider === 'onedrive' && oneDriveCloud
              ? Promise.resolve({
                  connected: true,
                  available: true,
                  accountName: oneDriveCloud.accountName,
                  accountSession: 'onedrive-session',
                })
              : Promise.resolve({ connected: false, available: false, accountName: null })
          }

          if (methodName === 'connectCloudAccount') {
            win.__cloudRequestId = String(options.requestId)
            if (options.provider === 'googledrive') win.__googleDrivePickMode = options.pickMode
            return Promise.resolve({ started: true })
          }
          if (methodName === 'cancelCloudAuth') {
            return Promise.resolve({ canceled: options.requestId === win.__cloudRequestId })
          }
          if (googleDriveCloud && options.provider === 'googledrive') {
            if (methodName === 'createCloudDocument') {
              win.__cloudCreateOptions = options
              return Promise.resolve({
                fileId: 'drive-copy',
                accountSession: options.accountSession,
                displayName: options.name,
                eTag: 'revision-1',
                lastModified: '2026-08-08T00:00:00Z',
              })
            }
          }
          if (oneDriveCloud && methodName === 'listCloudFolder' && options.provider === 'onedrive') {
            const folderId = typeof options.folderId === 'string' ? options.folderId : ''
            const entries = (oneDriveCloud.folders[folderId] ?? []).map(entry => ({
              ...entry,
              size: 0,
              lastModified: '2026-08-08T00:00:00Z',
            }))
            return Promise.resolve({ entries })
          }
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'sharePng') {
          win.__sharedPng = String(options.base64)
          return Promise.resolve({ displayName: 'Image.png', mimeType: 'image/png', bytes: atob(win.__sharedPng).length })
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'exportMarkdownPdf') {
          win.__lastAndroidPdfHtml = String(options.html)
          return Promise.resolve({
            displayName: options.suggestedName,
            mimeType: 'application/pdf',
            bytes: 1024,
          })
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'shareMarkdownDocuments') {
          win.__lastAndroidShareOptions = options
          const documents = options.documents as Array<{ markdown: string, suggestedName: string }>
          return Promise.resolve({
            displayName: documents[0].suggestedName,
            mimeType: 'text/markdown',
            bytes: documents.reduce((sum, doc) => sum + new TextEncoder().encode(doc.markdown).length, 0),
            imageCount: 0,
            sharedFileCount: documents.length,
          })
        }

        if (pluginName === 'AndroidDocuments' && methodName === 'shareMarkdownDocument') {
          win.__lastAndroidShareOptions = options
          const markdown = typeof options.markdown === 'string' ? options.markdown : ''
          const displayName =
            typeof options.suggestedName === 'string'
              ? options.suggestedName
              : 'Shared Markdown.md'
          return Promise.resolve({
            displayName,
            mimeType: 'text/markdown',
            bytes: new TextEncoder().encode(markdown).length,
            imageCount: 0,
            sharedFileCount: 1,
          })
        }

        if (documentMock && pluginName === 'AndroidDocuments') {
          const documentResult = {
            canceled: false,
            sourceUri: documentMock.sourceUri,
            displayName: documentMock.displayName,
            providerName: 'Test Documents',
            pathHint: documentMock.displayName,
            mimeType: 'text/markdown',
            markdown: documentMock.markdown,
            canWrite: documentMock.canWrite ?? true,
            persisted: true,
          }

          if (methodName === 'createMarkdownDocument') {
            win.__lastAndroidCreateOptions = options
            if (documentMock.createError) {
              return Promise.reject(documentMock.createError)
            }

            const displayName =
              documentMock.createResult?.displayName ??
              (typeof options.suggestedName === 'string' ? options.suggestedName : 'Saved Copy.md')

            return Promise.resolve({
              canceled: false,
              sourceUri: documentMock.createResult?.sourceUri ?? 'content://test/saved-copy',
              displayName,
              providerName: 'Test Documents',
              pathHint: displayName,
              mimeType: 'text/markdown',
              canWrite: documentMock.createResult?.canWrite ?? true,
              persisted: documentMock.createResult?.persisted ?? true,
            })
          }

          if (methodName === 'openMarkdownDocument') {
            return Promise.resolve(documentResult)
          }

          if (
            methodName === 'readMarkdownDocument' &&
            options.sourceUri === documentMock.sourceUri
          ) {
            if (documentMock.readError) {
              return Promise.reject(documentMock.readError)
            }
            return Promise.resolve(documentResult)
          }

          if (
            methodName === 'writeMarkdownDocument' &&
            options.sourceUri === documentMock.sourceUri
          ) {
            if (documentMock.writeError) {
              return Promise.reject(documentMock.writeError)
            }
            return Promise.resolve({
              ...documentResult,
              markdown: undefined,
            })
          }

          if (
            methodName === 'renameMarkdownDocument' &&
            options.sourceUri === documentMock.sourceUri &&
            documentMock.renameResult
          ) {
            return Promise.resolve({
              sourceUri: documentMock.renameResult.sourceUri,
              displayName: documentMock.renameResult.displayName,
              providerName: 'Test Documents',
              pathHint: documentMock.renameResult.displayName,
              canWrite: documentMock.renameResult.canWrite ?? true,
              persisted: documentMock.renameResult.persisted ?? true,
            })
          }
        }

        return Promise.reject({
          code: 'UNIMPLEMENTED',
          message: `${pluginName}.${methodName} is not mocked`,
        })
      },
    }
  }, { documentMock: androidDocument ?? null, mockOptions: options })
}
