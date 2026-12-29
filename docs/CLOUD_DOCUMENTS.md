# Cloud documents on Android

The [file browser](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/app/FileBrowser.kt) opens OneDrive folders in the app and uses the Google Drive picker for a file or destination folder. Local files work without a cloud login. For debugging a sign-in, use the Android OAuth client registered for that package and signing certificate. A locally generated debug certificate can differ from the registered one.

## Sign-in and cancellation

[NativeCloud](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/NativeCloud.kt) starts a browser request with a provider, request ID, state, PKCE verifier and requested action. The browser result must match the redirect and request. A matching cold-start redirect may complete a sign-in, but the app cannot apply a picker result to an editor that no longer exists.

An explicit sign-in starts a new account session. Each Google Drive file or folder selection also renews the credentials. Recent files stay linked only when Drive returns the same [user permission ID](https://developers.google.com/workspace/drive/api/reference/rest/v3/User) for both grants. A missing ID, a different user or a disconnect ends that link.

The app checks the session before using credentials and before accepting a result. A late refresh cannot restore a disconnected account or overwrite newer credentials. A request already sent can finish at the provider. Check the destination before retrying an interrupted file creation.

## Writes and conflicts

An accepted open binds the document to a provider, item ID, account session and content version. A background read for sharing cannot update that version. A successful write advances the remote version, while the document session tracks the specific text revision it saved.

- OneDrive sends the accepted ETag in `If-Match`. A 412 reports a conflict.
- Google Drive checks `headRevisionId` and write access before uploading. This check and the upload are separate operations. Another writer can change the file between them.
- A missing version, revoked permission or change of account can prevent writing. Keep the local edit, save a copy, then reopen the original to establish a new baseline.

## Verification

Use [the Android test suite](NATIVE.md) for request ownership, cancellation, refresh, provider errors and write conflicts. For live checks, use disposable files and separate test accounts. Keep tokens, redirect URLs, account identifiers and document text out of reports.

- Pick two Drive files in succession. Reopen the first from Recents, then switch accounts and confirm the old entry cannot use the new account.
- Cancel a login, replay a completed callback and change accounts during a request. Confirm each result applies only to its original request.
- Edit the remote file before saving locally. Confirm the conflict preserves the local edit, then save a copy and check both files.
