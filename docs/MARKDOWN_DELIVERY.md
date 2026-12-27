# Android 上的 Markdown 交付与 PDF

## 选择交付方式

| 需求 | 操作 | 接收方拿到什么 |
| --- | --- | --- |
| 更新原文件或另存 | 保存或另存为 | 原稿中的图片地址保留。应用不会为相邻图片创建目录，也不会移动原图。 |
| 只发文字和原链接 | 在「设置 → 图片与分享 → 分享图片」选「仅分享 Markdown」，再点分享 | Markdown 文件，含原有图片链接。 |
| 把图片作为独立附件发出 | 选「附带图片」（默认），再点分享 | Markdown 和可以附带的图片。接收应用可能分开存储或重命名各附件。 |
| 把文档和图片放在一起带走 | 选「Markdown 和图片（ZIP）」，再点分享 | 一个 ZIP 文件。解压整个压缩包，保留 `assets/` 与各文档的位置，再用支持相对图片路径的阅读器打开 Markdown。 |
| 固定阅读版式 | 在文档菜单选「导出为 PDF」 | 一个 A4 PDF。打印使用开始导出时的正文、文字方向和渲染设置，支持继续编辑和取消导出。 |

打开分享面板只表示系统已经接手。它无法确认接收应用是否保存了文件。取消面板不会撤销原稿的保存，也不会改变原文件的写入结果。

## 图片和重名规则

单篇 ZIP 使用文档主名，多篇使用 `Documents.zip`。每批文档共用一份图片清单。文档名、图片名各自按出现顺序分配，忽略大小写，重名时在扩展名前加 ` 2`、` 3` 等。多次分享同名文件时，每次都使用新的缓存目录和只读 URI。

```text
Documents.zip
├── Note.md
├── note 2.md
└── assets/
    ├── Image.png
    └── Image 2.png
```

文档中的 `![map](assets/Image%202.png)` 指向第二张图片。相同来源只复制一次。交付副本仅改动成功复制的图片目标，沿用 Muya 标出的行内图片、引用定义及 HTML 图片的原始范围。普通链接、行内代码与围栏示例保留原文。

- 已导入的图片来自应用图片目录。另行打开「附带已授权的 Android 链接图片」后，才能附带通过选图器授权且现在仍可读的外部图片。仅分享 Markdown 时不会附带这些文件。
- 无法复制的图片保留原地址，界面提示「部分图片仅保留了链接」。远程图片与相邻文件不会自动下载或读取。内嵌的图片数据已经在文稿中。
- [#221](https://github.com/Renakoni/marktext-android/issues/221) 中的 `![xxx](yyy.png)` 只有相对路径。需要离线交付时，先在编辑器中选择并导入图片，确认正文使用已导入的图片，再分享 ZIP。相邻目录的授权见 [#220](https://github.com/Renakoni/marktext-android/pull/220)。

## 打印与取消

PDF 包含正文中可显示的已导入图片和仍有选图授权的图片。图片单独分享的开关只控制 Markdown 附件。打印页禁用直接文件、内容提供方和网络访问。它通过原生拦截器读取经检查的图片，保留嵌入的字体与图形。需要远程图片时先将其导入。缺图时可收到带警告的 PDF。

打印沿用 [Android HTML 打印流程](https://developer.android.com/training/printing/html-docs)，等待页面、字体和图片就绪后排版并写入。取消按钮、会话切换和宿主销毁都能停止当前请求。取消或失败会关闭文件、释放打印页并清除当前未完成的副本。继续编辑不会改变已经提交打印的正文。可以直接重新导出以包含新输入。

## 验证与回退

- 在 Android 15 模拟器上，测试 APK 以另一个 UID 通过只读 URI 获取 ZIP 和 PDF。先删除合成原图并再次生成同名文件，再延迟读取第一份。解压后核对文档、图片字节、转义路径和重名后缀。用 Android `PdfRenderer` 检查两页 PDF 的第一页有图片，第二页不含直接文件路径指向的图片。
- 另从 Android 15 的实际菜单生成 3 页 A4 样本。用 Poppler 检查链接和提取文字，逐页查看渲染结果。中英混排、图片、表格、勾选状态、代码着色、数学和时序图可见。连续编号 01 至 30 各出现一次，末段和两条脚注完整，脚注按首次引用排序。
- 回归入口为 `mobile-delivery`、`mobile-share-intent`、`mobile-pdf-code`、`mobile-pdf-images`、`mobile-pdf-tasks`、`mobile-sequence-export` 和 `mobile-table-scroll`。原生测试见 `SharePreparationInstrumentationTest`、`PdfExportInstrumentationTest` 与 `PdfPrintAdapterInstrumentationTest`。
- 若接收应用不支持 ZIP，可切换回散件或仅分享 Markdown。回退实现时，ZIP 选项、桥接和打包应一起撤回。PDF 入口、请求取消和打印页资源策略可单独作为一组撤回。保留每次交付独立目录及原稿保护，无文稿迁移。
