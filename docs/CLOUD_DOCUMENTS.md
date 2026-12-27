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

## Renaming a recent cloud file

The single-selection menu requests fresh metadata only when opened. Rename
stays hidden for a read-only entry, an unavailable login, an unsupported
provider or an unverified item. The sheet uses the provider's current name.
Submitting it reads the Markdown under the same login to distinguish a
heading from a filename-derived title. A changed version, selection, recent
entry or editor session stops the request before dispatch. The mutation
sends only the new name.

- [OneDrive](https://learn.microsoft.com/en-us/graph/api/driveitem-update?view=graph-rest-1.0)
  uses the original item ID and `If-Match`. Shared shortcuts and deleted items
  are excluded. A name collision leaves the existing files in place. Only a
  matching editor can take the ETag from the successful metadata update.
  An absent response ETag blocks the next write until reopen.
- [Google Drive](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/update)
  requires [permission to edit and rename](https://developers.google.com/workspace/drive/api/reference/rest/v3/files)
  and rechecks the content revision before the metadata request. A concurrent
  change can still arrive after this check. A new content revision reported
  during rename belongs to unseen text, so the editor keeps its original
  revision for the next save.

Both providers must return the same file ID. The recent record gets the
confirmed name, path hint and provider label. Pins and recovery drafts keep
their existing keys. The editor recomputes its title from its own text.
Leaving the selection or reopening the file invalidates outstanding UI
results. If a dispatched request finishes at the provider after that,
reopen to see its current name.

## Verification and fallback

Run the cloud JVM tests, the `cloud-documents` Vitest suite, and the
`mobile-cloud-account`, `mobile-cloud-rename`, `mobile-document-switch` and `mobile-google-drive-save`
Playwright specs. Use disposable files and separate test accounts for live
browser, revocation and simultaneous edit checks. Keep credentials, redirect
URLs and document content out of logs and bug reports.

If a version or account check regresses, hide Rename and stop in-place cloud writes while
retaining open, local recovery and Save a copy. Roll back the WebView bridge
and native plugin together. Legacy token readers can ignore the session
field. Existing cloud URIs, pins and recovery keys stay unchanged.
