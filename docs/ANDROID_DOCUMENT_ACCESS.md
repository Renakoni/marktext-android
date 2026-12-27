# Android document access

The bridge reports `persisted` for an exact URI with a persisted **read** grant.
`canWrite` describes current access. A document provider must also advertise
[`FLAG_SUPPORTS_WRITE`](https://developer.android.com/reference/android/provider/DocumentsContract.Document#FLAG_SUPPORTS_WRITE).
Other content providers may omit the flags column. Only a completed write
confirms a save. Recheck access on every open and handle revocation during I/O.

| Source | Read and reopen | Write or rename |
| --- | --- | --- |
| Create | Use the URI returned by the picker. Keep the draft if durable read access is missing. | Write the captured bytes once. A successful creation alone gives no promise of later access. |
| File picker | Read the selected file, then take only offered persistable modes. | Check the actual URI grant and provider capabilities. |
| Open with or shared stream | Read the incoming content URI. Import temporary content as a draft when enabled. | A temporary import has no automatic write-back target. Recheck durable documents as for the picker. |
| Shared text | Text only, no URI. | Save a draft or choose a new destination. |
| Reopen | Resolve the exact URI again. A missing or revoked file may need to be selected again. | Recheck current access. A recent record cannot confer permission. |
| Rename | Adopt the returned URI and check its grants again. | Require a document URI and `FLAG_SUPPORTS_RENAME`. A provider can migrate only some permissions. |
| Directory | A file grant covers no siblings. A separate, explicitly selected tree is required. | No tree selection or directory writes in this bridge. |

## Failure and recovery

Existing files are backed up in memory before opening a truncating descriptor.
The writer attempts sync and checks length when the descriptor supports them.
A pipe has no reliable length. On failure the writer signals an abort and
attempts to restore the backup, retaining the original failure if restoration
also fails. A single URI cannot guarantee atomic replacement or recovery after
process death. Keep the editor content and recovery draft available on failure.

Only a complete reference snapshot may trigger cleanup. Native cleanup also
requires a complete grant ledger. It keeps linked images, unknown grants and
newly delivered documents until the WebView acknowledges the latter. An
unaccepted candidate stays protected until the plugin is recreated. Failed
releases stay in the ledger for a later retry.

## Attachment handoff

Use the existing Markdown image source and document URI as inputs. A local
import must resolve inside the private image directory. For a linked image,
the picker must provide durable read access before the link can be inserted.
For an existing link,
sharing requires both an image ledger entry and persisted read access.
A successful read permits display. Only successful staging adds a deliverable
copy. If the grant expires or the copy fails, keep the original reference and
offer reselection. Never accept an arbitrary filesystem path from Markdown.

Coordinate relative references with [PR #220](https://github.com/Renakoni/marktext-android/pull/220)
and [issue #223](https://github.com/Renakoni/marktext-android/issues/223).
The [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files)
separates file selection from directory access.
