<p align="center">
  <img src="docs/assets/logo.webp" alt="MarkText for Android logo" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <b>English</b>
    &nbsp;·&nbsp; <a href="docs/readme/README.zh-CN.md">简体中文</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.zh-TW.md">繁體中文</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.de.md">Deutsch</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.es.md">Español</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.fr.md">Français</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="docs/readme/README.tr.md">Türkçe</a>
  </sub>
</p>

Write Markdown offline on Android. The library, navigation, file picker and settings use Kotlin and Jetpack Compose. The editor loads a bundled copy of [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) in Android WebView.

> [!IMPORTANT]
> This development branch uses a new local database. Start with a clean installation. Export any documents and attachments you need from an older app before removing it. The native app does not import private data from previous versions.

<p align="center">
  <img src="docs/screenshots/native/home.png" width="31%" alt="Pinned and recent documents">
  <img src="docs/screenshots/native/editor.png" width="31%" alt="Editing a Markdown document">
  <img src="docs/screenshots/native/settings-dark.png" width="31%" alt="Settings in dark mode">
  <br>
  <sub>Android 15 emulator with sample documents and a demo account.</sub>
</p>

## Working with a document

- Create a draft or open a Markdown file with the Android file picker. Pin a document to keep it at the top of your library.
- Switch between writing, source and reading modes. Search within the document, jump to a heading or adjust text size and line spacing.
- Save to a file or connect a supported OneDrive or Google Drive account. On a write conflict, save a separate copy.
- Share Markdown, package local images in a ZIP or export a PDF. To resolve relative image paths, select the folder that contains the document. Access to linked files is optional.

## Building the app

Use JDK 21 and Android SDK 36. Run the following from the repository root. The debug APK installs separately from the release app.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Android 7.0 or newer is required. Editing needs a compatible WebView. See the [build and testing guide](docs/NATIVE.md) and [release checklist](docs/RELEASING.md).

`android/app/build/outputs/apk/debug/app-debug.apk`

---

This is an independent community project inspired by [MarkText](https://github.com/marktext/marktext). The MarkText team does not maintain this app. Muyu builds on [Muya](https://github.com/marktext/muya).

[MIT](LICENSE) · [Muyu](android/editor/README.md) · [ICU4J](third_party/icu4j-charset-detector/LICENSE) · [Lucide](android/app/src/main/res/raw/ui_lucide_license.txt) · [Published versions](https://github.com/Renakoni/marktext-android/releases)
