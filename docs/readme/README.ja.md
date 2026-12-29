<p align="center">
  <img src="../assets/logo.webp" alt="MarkText for Android のロゴ" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <a href="../../README.md">English</a>
    &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
    &nbsp;·&nbsp; <a href="README.zh-TW.md">繁體中文</a>
    &nbsp;·&nbsp; <a href="README.de.md">Deutsch</a>
    &nbsp;·&nbsp; <a href="README.es.md">Español</a>
    &nbsp;·&nbsp; <a href="README.fr.md">Français</a>
    &nbsp;·&nbsp; <b>日本語</b>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

Android でオフラインでも Markdown を書けます。ライブラリ、画面遷移、設定には Kotlin と Jetpack Compose を使い、編集画面では Android WebView で同梱の [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) を読み込みます。

> [!IMPORTANT]
> この開発ブランチは新規インストールを前提としています。以前のアプリを削除する前に、必要な文書と添付ファイルを別の場所に保存してください。新しいデータベースには旧版のアプリ内データを引き継ぎません。

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="ピン留めした文書と最近開いた文書">
  <img src="../screenshots/native/editor.png" width="31%" alt="Markdown 文書の編集画面">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="ダークモードの設定画面">
  <br>
  <sub>Android 15 エミュレータで撮影しました。文書とアカウントはサンプルです。</sub>
</p>

## 文書の編集と共有

- 下書きを作成したり、Android のファイル選択画面から Markdown ファイルを開いたりできます。よく使う文書は上部に固定できます。
- 編集、ソース、閲覧の各モードを切り替えられます。本文の検索、見出しへの移動、文字サイズや行間の調整もできます。
- 端末への保存に加え、OneDrive や Google ドライブに接続できます。競合した場合は別のコピーを保存できます。
- Markdown のまま共有するほか、画像を含む ZIP や PDF に書き出せます。相対パスの画像には文書のあるフォルダを指定します。リンク画像を含めるかどうかも選べます。

## ソースからビルド

JDK 21 と Android SDK 36 を用意し、リポジトリのルートで次のコマンドを実行してください。デバッグ版と正式版は併用できます。

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Android 7.0 以降に対応し、編集には互換性のある WebView が必要です。[開発ガイド](../NATIVE.md)と[リリース手順](../RELEASING.md)をご覧ください。

`android/app/build/outputs/apk/debug/app-debug.apk`

---

[MarkText](https://github.com/marktext/marktext) に着想を得た、独立したコミュニティプロジェクトです。Muyu は [Muya](https://github.com/marktext/muya) を基にしています。

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [公開済みのバージョン](https://github.com/Renakoni/marktext-android/releases)
