# Document sessions on Android

The document id identifies a draft or URI in history, pins, folds and reading positions.
Each accepted open gets a fresh in-memory `documentSession.id`, including a second open
of the same URI. Retrying a failed editor mount keeps the session. Closing clears it.

| Entry | When it may replace the document | Source | Cancel or failure | Leaving the editor |
| --- | --- | --- | --- | --- |
| Recovery reload | Before launch Intents and startup preferences | One-shot handoff with the original target and access flags | Missing handoff falls through to normal startup. A failed mount keeps the text for Retry. | Preserve the restored target or ask before discarding. |
| Last edit | Startup still owns Home and a recent entry exists | Most recent activity, using the regular recent path | Stay on Home. A later tap or Intent takes precedence. | Follow the underlying target. |
| New | Explicit Home action or the blank startup preference | Empty local draft | Failed mount offers Retry. | Empty drafts can close. For content, offer a device save, local retention when available, or discard. |
| Recent draft | The selected record still exists | Local draft id | Stay on Home if missing. | Save locally. A storage failure keeps the editor open. |
| Recent file | The original Home visit still owns the request | SAF or cloud URI | Stay on Home and show the current read error. | Write back or offer recovery and copy options. |
| System picker | The original Open page still owns the request | Android picker result | Cancellation stays on Open. A current error goes to Home. | Follow the file target and its write access. |
| OneDrive or Google Drive | The original folder or picker still owns the result | Cloud content and version | Show a current error in the browser or on Open. Leaving or choosing again abandons the read. | Write against the accepted version. |
| Open With or shared file | The previous document is protected or the user approves discard | Persisted URI, or a named draft for a temporary grant | Keep the original editor on blocked preservation. | Temporary imports use draft exit options. Persisted files use file exit options. |
| Shared text | Same preservation gate as Open With | New local draft, in memory if drafts are disabled | A failed import keeps the previous editor. | Use draft exit options. |

## Integrating a source

1. Call `beginOpen()` before the first await. Keep that request through every callback.
   Check `isCurrent()` for error, loading and navigation effects. Page departures, account
   changes and new choices invalidate previous work.
2. Pass the candidate to `request.accept()` once. Only this path installs document state,
   resets the workspace and starts the editor. Background reads cannot set the cloud
   write version. A successful save-as may adopt a new target after its session check.
3. Capture the session id before saving, sharing or exporting. Check it again after I/O,
   alongside target and content checks. `saveBeforeLeaving` rechecks the text after
   saving and retries if the user continued typing.
4. Incoming Intents wait while choosing a save destination or answering a preservation
   prompt. The latest waiting Intent wins. A failed mount still has a document to protect.

For a source-specific rollback, keep request ownership and session checks around the
previous reader. Run `mobile-document-switch`, `mobile-editor-failure` and
`mobile-share-intent` with the session and persistence unit tests.
