<p align="center">
  <img src="../assets/logo.webp" alt="Logo von MarkText for Android" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <a href="../../README.md">English</a>
    &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
    &nbsp;·&nbsp; <a href="README.zh-TW.md">繁體中文</a>
    &nbsp;·&nbsp; <b>Deutsch</b>
    &nbsp;·&nbsp; <a href="README.es.md">Español</a>
    &nbsp;·&nbsp; <a href="README.fr.md">Français</a>
    &nbsp;·&nbsp; <a href="README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

Markdown offline auf Android schreiben. Bibliothek, Navigation und Einstellungen nutzen Kotlin und Jetpack Compose. Im Editor lädt Android WebView das mitgelieferte [Muyu Mobile](https://github.com/Renakoni/muyu-mobile).

> [!IMPORTANT]
> Dieser Entwicklungszweig setzt eine Neuinstallation voraus. Sichere Dokumente und Anhänge separat, bevor du eine ältere App entfernst. Die neue Datenbank übernimmt keine privaten Daten aus früheren Versionen.

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="Angeheftete und zuletzt geöffnete Dokumente">
  <img src="../screenshots/native/editor.png" width="31%" alt="Ein Markdown-Dokument bearbeiten">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="Einstellungen im Dunkelmodus">
  <br>
  <sub>Android-15-Emulator mit Beispieldokumenten und einem Demokonto.</sub>
</p>

## Schreiben und teilen

- Erstelle Entwürfe, öffne Markdown-Dateien über die Android-Dateiauswahl und hefte häufig verwendete Dokumente an.
- Wechsle zwischen Bearbeitung, Quelltext und Leseansicht. Suche im Dokument, springe zu Überschriften und passe Schriftgröße und Zeilenabstand an.
- Speichere lokal oder verbinde OneDrive oder Google Drive. Bei einem Konflikt kannst du eine Kopie speichern.
- Teile Markdown, ein ZIP-Archiv mit Bildern oder eine PDF-Datei. Wähle für relative Bildpfade den Ordner des Dokuments aus. Verknüpfte Bilder sind optional.

## Aus dem Quellcode bauen

Führe den Befehl mit JDK 21 und Android SDK 36 im Projektstamm aus. Die Debug-App lässt sich neben der veröffentlichten App installieren.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Ab Android 7.0. Zum Bearbeiten ist eine kompatible WebView erforderlich. Siehe [Entwicklung und Tests](../NATIVE.md) und [Veröffentlichung](../RELEASING.md).

`android/app/build/outputs/apk/debug/app-debug.apk`

---

Dieses unabhängige Community-Projekt ist von [MarkText](https://github.com/marktext/marktext) inspiriert. Muyu basiert auf [Muya](https://github.com/marktext/muya).

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [Veröffentlichte Versionen](https://github.com/Renakoni/marktext-android/releases)
