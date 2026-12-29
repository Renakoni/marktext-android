# Native Android development

[简体中文](NATIVE.zh-CN.md) · [Cloud documents](CLOUD_DOCUMENTS.md) · [UI](../DESIGN.md) · [Delivery](MARKDOWN_DELIVERY.md)

The project builds a single Android application from [`android/`](../android/). Use a clean install and synthetic documents. This branch makes a breaking change to the storage model. It has no importer for previous installations.

## Build and inspect an APK

Install JDK 21 and Android SDK platform 36. Set `ANDROID_HOME` or configure `sdk.dir` in an untracked `android/local.properties`. The [Gradle wrapper](../android/gradle/wrapper/gradle-wrapper.properties) and the [offline Muyu archive](../android/editor/README.md) are checked in. Gradle needs access to the configured dependency repositories on the first build.

Run from the Git root.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
python3 scripts/check-editor-apk.py android/app/build/outputs/apk/debug/app-debug.apk
```

On Windows, use `android\gradlew.bat -p android` and `python`. To work in Android Studio, open the `android` directory. The build targets Java and Kotlin bytecode 17, Android API 36 and a minimum of API 24.

The debug application ID is `io.github.renakoni.marktextandroid.debug`. Choose an empty test emulator. The following commands install the debug app and launch its main activity.

```sh
adb -s "$ANDROID_SERIAL" install android/app/build/outputs/apk/debug/app-debug.apk
adb -s "$ANDROID_SERIAL" shell am start -n io.github.renakoni.marktextandroid.debug/io.github.renakoni.marktextandroid.MainActivity
```

## Code ownership

All packages below are under [`io.github.renakoni.marktextandroid`](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/). Device tests live under `src/androidTest`, JVM tests under `src/test`, and the initial Room schema under `android/app/schemas`.

| Entry | Responsibility |
| --- | --- |
| `MainActivity`, `app/MarkTextApp` | Receive cold and warm intents, route full-screen settings and file selection, and keep the active editor mounted. |
| `app/WorkspaceModel`, `app/FileBrowser` | Bind a controller to each session, dispatch picker and cloud results to their owners, and coordinate the library. |
| `ui/` | Compose pages, theme, localization, text settings, list actions, file browser and image preview. |
| `document/` | Own the current document, snapshot revisions, save queue, recovery copies, exit and Room transactions. |
| `editor/` | Host the offline Muyu page, check capabilities, bind the IME and handle renderer loss. |
| `NativeStorage`, `NativeCloud`, `storage/` | Read and write files, verify URI access and account identity, preserve encoding, and resolve document images. |
| `AndroidDelivery`, `delivery/`, `app/WorkspaceSharing` | Prepare isolated Markdown, image, ZIP and PDF copies for a receiving app. |
| [Java services](../android/app/src/main/java/io/github/renakoni/marktextandroid/) | Implement the codec, provider I/O, cloud clients, staged files and Android print adapter. |

UI callbacks carry document IDs and selections. Markdown stays out of navigation arguments, saved instance state and picker intents. The session owns writes. Only a confirmed snapshot from the active session and revision can advance its saved status. A failed or conflicting write keeps the editor open. The user can save a separate copy or retain a confirmed recovery draft.

Opening a recent cloud file uses the account session recorded with the file. Reading it for a share cannot advance the editor’s write version. Relative image paths resolve against a folder the user selected for that document. A share grants the recipient read access to a prepared copy. It never hands out the source provider grant.

## Offline editor

Change the engine in [Muyu Mobile](https://github.com/Renakoni/muyu-mobile). Follow the [archive update procedure](../android/editor/README.md) to update the version, source commit, SHA-256 and ZIP together. Gradle checks the digest before extracting the page into `assets/muyu/`. The APK verifier checks the entry point, protocol, asset set, file contents and licenses, including the app, ICU and Lucide notices.

The host opens `https://appassets.androidplatform.net/assets/muyu/index.html` from local assets. Editing depends on the installed WebView and its messaging and JavaScript capabilities. A device can meet the Android minimum and still need a newer WebView to edit. On failure, the native page keeps the last confirmed copy available. A renderer restart cannot confirm uncommitted input.

## Test the app

Run the device suite on a dedicated emulator with synthetic accounts and files.

```sh
./android/gradlew -p android :app:connectedDebugAndroidTest
```

[Android Debug Build](../.github/workflows/android-debug.yml) runs the JVM suite, builds both APKs, verifies Muyu, uploads the app and runs lint. [Android Connected Tests](../.github/workflows/android-connected.yml) runs on the target API 36. [Android Host](../.github/workflows/android-host.yml) also covers APIs 24, 25 and 37 for host changes.

Use a fresh app process to verify a saved file with a UTF-8 BOM, CRLF and a local image. Confirm both the persisted content and the bytes read by a separate receiving app. Check concurrent edits, denied access, a changed cloud version, repeated external opens, a disabled WebView and cancellation of a PDF export. Test Chinese composition with one active input source. Record the OS, IME and WebView versions. Emulator checks alone cannot establish behavior on physical devices or in a live cloud account.

For distribution, follow [the release checklist](RELEASING.md).
