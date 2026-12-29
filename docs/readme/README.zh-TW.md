<p align="center">
  <img src="../assets/logo.webp" alt="MarkText for Android 標誌" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <a href="../../README.md">English</a>
    &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
    &nbsp;·&nbsp; <b>繁體中文</b>
    &nbsp;·&nbsp; <a href="README.de.md">Deutsch</a>
    &nbsp;·&nbsp; <a href="README.es.md">Español</a>
    &nbsp;·&nbsp; <a href="README.fr.md">Français</a>
    &nbsp;·&nbsp; <a href="README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

在 Android 上離線撰寫 Markdown。首頁、導覽、檔案選擇和設定使用 Kotlin 與 Jetpack Compose，編輯區透過 Android WebView 載入隨附的 [Muyu Mobile](https://github.com/Renakoni/muyu-mobile)。

> [!IMPORTANT]
> 這個開發分支採用新的本機資料庫，僅支援全新安裝。移除舊版前，請另存要保留的文件和附件。新版不會匯入舊版的私有資料。

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="已釘選和最近開啟的文件">
  <img src="../screenshots/native/editor.png" width="31%" alt="Markdown 編輯頁面">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="深色模式下的設定頁面">
  <br>
  <sub>畫面擷取自 Android 15 模擬器，文件與帳號均為範例。</sub>
</p>

## 寫作與分享

- 建立草稿，或透過系統檔案選擇器開啟 Markdown 文件。常用文件可以置頂。
- 在編輯、原始碼與閱讀模式間切換，搜尋文字、跳到標題，調整字級和行距。
- 將文件儲存到裝置，也可連接 OneDrive 或 Google 雲端硬碟。寫入衝突時可另存副本。
- 分享 Markdown、將本機圖片打包為 ZIP，或匯出 PDF。若圖片使用相對路徑，請選取文件所在資料夾。可自行決定是否附上已授權的外部圖片。

## 從原始碼建置

準備 JDK 21 和 Android SDK 36，在儲存庫根目錄執行以下指令。偵錯版可與正式版並存。

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

最低支援 Android 7.0，編輯需要相容的 WebView。詳見[原生工程指南](../NATIVE.zh-CN.md)和[發行清單](../RELEASING.md)。

`android/app/build/outputs/apk/debug/app-debug.apk`

---

本專案由社群獨立維護，設計靈感來自 [MarkText](https://github.com/marktext/marktext)，與其官方團隊無隸屬關係。Muyu 以 [Muya](https://github.com/marktext/muya) 為基礎。

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [已發行版本](https://github.com/Renakoni/marktext-android/releases)
