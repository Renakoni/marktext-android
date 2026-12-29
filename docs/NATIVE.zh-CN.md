# Android 原生工程

## 本地开发

使用 JDK 21、Android SDK 36，在 Android Studio 打开 [android](../android/) 目录。也可以在仓库根目录运行以下命令。首次构建时 Gradle 需要下载依赖。已完整缓存依赖的环境可添加 `--offline`。

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
python3 scripts/check-editor-apk.py android/app/build/outputs/apk/debug/app-debug.apk
```

Windows 下将第一条命令的入口换为 `android\gradlew.bat`，第二条使用 `python`。调试包名是 `io.github.renakoni.marktextandroid.debug`。只在专用测试设备上安装，使用空白应用数据和合成样稿。正式包沿用既有包名与签名，本轮不支持从旧客户端迁移。

模块为单个 `:app`，Kotlin 和 Java 都生成 JVM 17 字节码。最低 API 24，编译和目标 API 36。系统版本满足最低要求时，编辑正文仍需 WebView 支持消息监听和编辑页所用的 JavaScript 特性。

## 模块接入

| 入口 | 职责和交接 |
| --- | --- |
| [MainActivity](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/MainActivity.kt) 和 [MarkTextApp](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/app/MarkTextApp.kt) | 接收冷启动和运行中的外部请求。会话决定首页或编辑页，设置和文件选择以全屏对话框打开，保留当前编辑器。 |
| [WorkspaceModel](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/app/WorkspaceModel.kt) 和 [FileBrowser](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/app/FileBrowser.kt) | 每个会话绑定一个编辑器，分发打开、保存、文件选择和登录结果。导航参数不传正文。 |
| [ui](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/) | 提供首页、最近与置顶、设置、文件与图片预览。页面接收状态和操作回调。详见[设计说明](../DESIGN.md)。 |
| [document](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/document/) | 通过 DocumentSession 管理修订、排队写回、另存、退出与恢复。Room 保存文稿索引和分块正文，初始结构见 [schema](../android/app/schemas/)。 |
| [editor](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/editor/) | 托管离线正文页、输入法、选区、模式、搜索和大纲。未结束的组词不会被当作已确认快照。 |
| [NativeStorage](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/NativeStorage.kt) 和 [NativeCloud](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/NativeCloud.kt) | 读取文稿、保留编码与换行、处理系统授权、图片和[云端版本冲突](CLOUD_DOCUMENTS.md)。 |
| [WorkspaceSharing](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/app/WorkspaceSharing.kt) 和 [AndroidDelivery](../android/app/src/main/kotlin/io/github/renakoni/marktextandroid/AndroidDelivery.kt) | 按当前修订导出，交给系统分享面板。详见[附件、ZIP 和 PDF](MARKDOWN_DELIVERY.md)。 |

打开文件后，由会话决定是否接受读取结果。只有已获得持久授权的文件可作为长期目标。临时流和分享文本先保存成草稿。用户在写回期间继续输入时，已完成的写入只确认它对应的修订。保存失败或遇到冲突时保留编辑页，允许另存或者明确选择如何处理。

Android 工程直接使用签入的 [Muyu 离线包](../android/editor/README.md)。需要更改正文协议时先在 [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) 修改并生成发布包，再同步版本、提交和摘要。Gradle 在解压前核对 ZIP，APK 检查脚本逐项核验入口、资源和许可。正文页加载失败时，原生层仍可交付已确认的 Markdown。渲染进程丢失前尚未确认的输入无法据此恢复。

## 验收

在只连接一台专用模拟器的环境中运行设备测试。

```sh
./android/gradlew -p android :app:connectedDebugAndroidTest
```

- [构建检查](../.github/workflows/android-debug.yml) 运行 JVM 用例、构建应用和测试 APK、核对离线资源并执行 Lint。
- [常规设备检查](../.github/workflows/android-connected.yml) 使用目标 API 36。[宿主矩阵](../.github/workflows/android-host.yml) 补充 API 24、25 和 37。CI 在全新模拟器上另行运行 [跨进程检查](../scripts/check-native-session.sh)，核对文件、附件、强停和冷启动。
- 组合验收应覆盖保存中继续输入、连续外部打开、授权撤销、另存取消、中文跨段组词和撤销、[长文档](large-document.md)、[无障碍](ACCESSIBILITY.md)及接收端实际读取。请分开记录模拟器、真机、测试账户和实际云服务的结果。
- 发布前按[发布清单](RELEASING.md)复核签名、安装和交付。不要把真实文稿、登录回调、令牌或私有路径写入公开报告。
