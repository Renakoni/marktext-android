# Android 界面与排版

用户进入应用后先看到文稿。新建、打开、查找和继续写作是首页的主要动作。多选、置顶、改名、分享和移除由当前选择决定。文稿正文、保存状态和文件名分别显示，避免用一个名称同时表示标题、位置和写入结果。

[首页](docs/screenshots/native/home.png)、[编辑页](docs/screenshots/native/editor.png)、[文件位置](docs/screenshots/native/files-local.png)和[深色设置页](docs/screenshots/native/settings-dark.png)均在 Android 15 模拟器上截取。首页使用示例文稿与演示账号，文件页展示登录前的状态。

## 实现位置

| 页面 | 入口 | 核对重点 |
| --- | --- | --- |
| 首页与列表 | [HomeScreen](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/HomeScreen.kt)、[DocumentRow](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/DocumentRow.kt) | 置顶顺序、长标题、搜索和选择状态 |
| 文件位置 | [FilesScreen](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/FilesScreen.kt) | 当前目录、返回、账号变更、重试与另存 |
| 编辑区 | [EditorWorkspace](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/editor/EditorWorkspace.kt) | 选区、键盘、滚动、写入状态和末行可见性 |
| 设置 | [SettingsScreen](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/SettingsScreen.kt)、[UiSettings](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/UiSettings.kt) | 主题、字号、行高、语言、排序和插图方式 |
| 图片 | [ImagePreview](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/ImagePreview.kt) | 预览、缩放、读取失败、原图与 PNG 分享 |

## 文字与颜色

[MarkTextTheme](android/app/src/main/kotlin/io/github/renakoni/marktextandroid/ui/theme/MarkTextTheme.kt) 将纸张、墨色和强调色映射到 Compose Material 3 的颜色角色。应用默认跟随系统明暗与语言。编辑区初始字号为 16，行高为 1.6。字号范围为 12 到 32，行高范围为 1.2 到 2.0。系统文字缩放由原生层传给离线编辑器，避免 WebView 再次叠加字号缩放。

调试排版时，在同一份中英文样稿中加入全角标点、长文件名、粗体、软换行、代码和表格。对照浅色、深色、横屏、窄屏与大字，观察标题、正文、选区和光标的位置。动效和配色应让位于阅读、输入和保存反馈。详细步骤见[无障碍复核](docs/ACCESSIBILITY.md)。

[原版排版记录](https://github.com/Renakoni/marktext-android/blob/a56d963165954672e10391304e1c20f45ed9a7b6/DESIGN.md)及既有界面截图保留作历史对照。原生实现以当前 Compose 页面和离线编辑器为准。
