# Cloud documents on Android

## Which login owns a request

Each OneDrive sign-in or Google Drive picker creates a fresh `requestId`.
Android keeps the OAuth state and verifier in app-private storage. Only a
matching redirect can consume them. Pending and completed events carry the
request id and provider. The WebView installs listeners for one trip and
removes them on completion, cancellation or teardown.

Returning to a visible app can mean Back or a redirect. Android confirms
whether the request is still waiting for a redirect before the WebView
unlocks the picker. Explicit cancellation also abandons a running exchange.
An old completion cannot save credentials after cancellation, disconnect
or a replacement trip. After process death a matching cold-start redirect
can finish a login, but cannot resume a document or folder choice whose
editor no longer exists.

Each successful interactive login gets a fresh, opaque `accountSession`.
It survives process restart and token refresh. Existing grants acquire a
session on first use. A queued operation checks that identity before using
credentials and again before returning its result. A late refresh cannot
restore a disconnected account or erase its replacement. A request already
sent to the old account can still finish there. Check the provider before
retrying a create whose outcome was interrupted.

## Which version can be written

| Operation | Effect on the editor |
| --- | --- |
| Browse, share, read in the background, reject a late download | No change to the editor's write version |
| Accept an open or switch to a created copy | Bind the URI, login and version to a fresh editor session |
| Successful upload while the user continues typing | Advance that session's remote version. The save workflow separately checks which text revision was committed. |
| Same URI reopened while an upload is running | The previous result can update only its original version object |
| Missing version, changed login, conflict or lost permission | Keep the edit and offer recovery or Save a copy. Reopen explicitly to establish a new baseline. |

OneDrive sends the accepted ETag in `If-Match`. A 412 reports conflict.
Google Drive checks `headRevisionId` and write access before uploading.
Another writer can still change the file between the check and the upload.
Never advance the accepted revision from a later metadata or sharing read.

## Verification and fallback

Run the cloud JVM tests, the `cloud-documents` Vitest suite, and the
`mobile-cloud-account`, `mobile-document-switch` and `mobile-google-drive-save`
Playwright specs. Use disposable files and separate test accounts for live
browser, revocation and simultaneous edit checks. Keep credentials, redirect
URLs and document content out of logs and bug reports.

If a version or account check regresses, stop in-place cloud writes while
retaining open, local recovery and Save a copy. Roll back the WebView bridge
and native plugin together. Legacy token readers can ignore the session
field. Existing cloud URIs, pins and recovery keys stay unchanged.
