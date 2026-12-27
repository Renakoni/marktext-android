import type { PluginListenerHandle } from '@capacitor/core'
import { AndroidDocumentError } from '../../lib/androidDocuments'
import {
  addCloudAuthListener,
  addCloudAuthPendingListener,
  cancelCloudAuth,
  connectCloudAccount,
  type CloudAuthEvent,
  type CloudPickMode,
  type CloudProviderId,
} from '../../lib/cloudDocuments'

type Connected = CloudAuthEvent & { accountSession: string }

/** One browser trip owns its listeners, cancellation and result, including save-as picks. */
export function createCloudAuthFlow() {
  let cancelActive: (() => void) | null = null

  function connect(provider: CloudProviderId, mode: CloudPickMode, onExchange?: () => void) {
    cancelActive?.()
    const requestId = crypto.getRandomValues(new Uint32Array(4)).join('-')
    const matches = (event: Pick<CloudAuthEvent, 'provider' | 'requestId'>) =>
      event.provider === provider && event.requestId === requestId

    return new Promise<Connected | null>((resolve, reject) => {
      const handles: PluginListenerHandle[] = []
      let exchanging = false
      let started = false

      function finish(result: Connected | null, error?: unknown) {
        if (cancelActive !== cancel) return
        cancelActive = null
        document.removeEventListener('visibilitychange', onVisible)
        for (const handle of handles) void handle.remove()
        if (error) reject(error)
        else resolve(result)
      }

      function cancel() {
        finish(null)
        if (started) void cancelCloudAuth(provider, requestId, false).catch(() => {})
      }

      function onVisible() {
        if (document.visibilityState !== 'visible' || exchanging || !started) return
        // The redirect may already be exchanging before its event reaches JS.
        // Only the native side can confirm that the browser was abandoned.
        void cancelCloudAuth(provider, requestId, true).then(
          ({ canceled }) => { if (canceled) finish(null) },
          error => finish(null, error),
        )
      }

      async function register(listener: Promise<PluginListenerHandle>) {
        const handle = await listener
        if (cancelActive === cancel) handles.push(handle)
        else await handle.remove()
      }

      cancelActive = cancel
      void Promise.all([
        register(addCloudAuthPendingListener(event => {
          if (cancelActive !== cancel || !matches(event) || exchanging) return
          exchanging = true
          onExchange?.()
        })),
        register(addCloudAuthListener(event => {
          if (!matches(event)) return
          if (event.connected && event.accountSession) {
            finish({ ...event, accountSession: event.accountSession })
          } else if (event.errorCode === 'CLOUD_AUTH_CANCELED') {
            finish(null)
          } else {
            finish(null, new AndroidDocumentError(
              event.errorCode ?? 'CLOUD_AUTH_FAILED', 'Cloud sign-in failed',
            ))
          }
        })),
      ]).then(async () => {
        if (cancelActive !== cancel) return
        started = true
        document.addEventListener('visibilitychange', onVisible)
        await connectCloudAccount(provider, requestId, mode)
      }).catch(error => finish(null, error))
    })
  }

  return { connect, cancel: () => cancelActive?.() }
}
