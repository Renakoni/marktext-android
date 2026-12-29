<p align="center">
  <img src="../assets/logo.webp" alt="MarkText for Android 徽标" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <a href="../../README.md">English</a>
    &nbsp;·&nbsp; <b>简体中文</b>
    &nbsp;·&nbsp; <a href="README.zh-TW.md">繁體中文</a>
    &nbsp;·&nbsp; <a href="README.de.md">Deutsch</a>
    &nbsp;·&nbsp; <a href="README.es.md">Español</a>
    &nbsp;·&nbsp; <a href="README.fr.md">Français</a>
    &nbsp;·&nbsp; <a href="README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

在 Android 上离线写 Markdown。首页、导航、文件选择和设置使用 Kotlin 与 Jetpack Compose，正文编辑区通过 Android WebView 加载随包发布的 [Muyu Mobile](https://github.com/Renakoni/muyu-mobile)。

> [!IMPORTANT]
> 这个开发分支采用全新的本地数据库，只支持全新安装。移除旧应用前，请将需要保留的文稿和附件另存到独立位置。新版不导入旧版私有数据。

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="首页的置顶和最近文稿">
  <img src="../screenshots/native/editor.png" width="31%" alt="Markdown 编辑页">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="深色模式下的设置页">
  <br>
  <sub>在 Android 15 模拟器上截取，文稿和账号均为示例。</sub>
</p>

## 写作与交付

- 新建草稿，或通过系统文件选择器打开 Markdown 文稿。常用文稿可以置顶。
- 在编辑、源码和阅读模式间切换，查找文字、跳转到标题，按需调节字号和行距。
- 将文稿保存到设备，也可以连接 OneDrive 或 Google 云端硬盘。遇到写入冲突时可另存一份副本。
- 直接分享 Markdown、将本地图片打包进 ZIP，或导出 PDF。相对路径图片需要选择文稿所在文件夹。是否附带已授权的外部图片由你决定。

## 从源码构建

准备 JDK 21 和 Android SDK 36，在仓库根目录运行以下命令。调试版有独立包名，可以与正式版共存。

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

最低支持 Android 7.0，正文编辑需要兼容的 WebView。开发与验证步骤见[原生工程指南](../NATIVE.zh-CN.md)和[发布清单](../RELEASING.md)。

`android/app/build/outputs/apk/debug/app-debug.apk`

---

本项目由社区独立维护，设计灵感来自 [MarkText](https://github.com/marktext/marktext)，与其官方团队无隶属关系。Muyu 基于 [Muya](https://github.com/marktext/muya) 开发。

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [已发布版本](https://github.com/Renakoni/marktext-android/releases)
