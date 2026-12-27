# Sharing a picture from the reader

In reading mode, tap a picture to preview it. Choose **Share original** to send the bytes of an imported photo or an opted-in linked image. This preserves animation, transparency and metadata such as location. Choose **PNG** to send the rendered image, including a single frame of an animation. A failed original never triggers a PNG export. Opening the Android chooser does not confirm delivery.

<img src="screenshots/reader-image-share.png" alt="Image preview on a 320px mobile viewport with separate PNG and original actions and a location warning" width="320">

| Image in the reader | Source of the share | Lifetime |
| --- | --- | --- |
| Imported copy | A `marktext-image://local/` destination resolving to a file inside the private images directory | The app owns the import. Copying a selected image can put its URI and the original Markdown on the clipboard. |
| Android link | A `marktext-image://android/` destination with an image-picker ledger entry and a current persisted read grant | The provider owns the original. Enable image attachments and **Include linked Android images** to offer the original. Re-select the source if access is lost. |
| Diagram, SVG, data or blob preview | Explicit PNG export when the preview is readable | A rendered copy uses its own share directory. |
| Remote URL or unresolved relative path | No original share | Preserve the Markdown. Opening a document grants no access to its siblings. |

Muya carries the mapped destination of the clicked inline or reference image through both the asynchronous load and cached render. The active editor must still own the preview. The destination must resolve to the displayed URL. The bridge never converts a WebView URL into a local path.

Android checks [image bounds and MIME type](https://developer.android.com/reference/android/graphics/BitmapFactory.Options#inJustDecodeBounds) without allocating a full bitmap. Sharing rechecks access, streams the source into a fresh directory and identifies the actual copy before naming it. JPEG, GIF, PNG and WebP retain their bytes even if the filename is misleading. A header check cannot verify every frame of a damaged file.

The receiving app gets a [temporary read grant](https://developer.android.com/reference/androidx/core/content/FileProvider) for one FileProvider URI. Each standalone original or PNG has a separate directory under `cache/shared-images/`. The next standalone image share removes copies older than seven days. This is a cache, so Android may reclaim it earlier. Receivers should read the file while the grant is live and save a private copy for later use.

## Document attachments and cleanup

- Opening, undoing, editing and saving keep the original image references. A reference removed in the editor may return through undo. Image cleanup is a separate maintenance operation. Cleanup keeps files referenced by drafts, copies protected by external documents and unregistered legacy files. The grant ledger marks linked images separately from documents.
- Single and batch Markdown shares use `getShareImageOptions`, `managedImageRanges` and `SharePreparation.prepareMarkdown`. Pass UTF-16 ranges for the exact text being delivered. Only successfully staged destinations are replaced in that copy. Link-only mode overrides the linked-image setting. A recipient needs the attachment layout to resolve relative URLs.
- Choose **Markdown and images (ZIP)** to keep the folder layout in one file. Extract the entire archive before opening a document. See [Markdown and PDF delivery](MARKDOWN_DELIVERY.md) for naming, missing images and cancellation.
- [#347](https://github.com/Renakoni/marktext-android/pull/347) covers linked Markdown attachments. [#220](https://github.com/Renakoni/marktext-android/pull/220) tracks separate SAF tree authorization. Standalone sharing acquires no directory grant.

## Verification

`mobile-media-viewer.spec.ts` checks the preview choices and bridge payload. `SharePreparationInstrumentationTest` opens the send intent in a different UID after two same-name shares and after revocation. `ImageClipboardInstrumentationTest` checks the original Markdown and transparent pixels. The receiver exists only in the instrumentation APK.
