# 长文档编辑、搜索与导出

## 复现样稿

使用 UTF-8、LF 和以下 Kotlin 表达式生成 638,430 字节的合成样稿。该样稿用来比较同一设备上的结果，不作为文件大小门槛。

```kotlin
val paragraph = "沿着**石桥**一直走到日落，沿途经过不少村庄，河边的芦苇有一片被风吹倒了。"
val markdown = "开头\n\n" + (paragraph.repeat(5) + "\n\n").repeat(1200) + "## 终点\n\n结尾🌱\n"
```

## 测量与断言

1. 记录 Android、WebView、可用内存、应用提交、Muyu 版本和是否冷启动。分别记录开始打开、编辑器就绪和首次输入完成的时间。
2. 在首段插入一个字，立即取得快照，逐字比较全文。检查段落、空行和文末表情均保留。
3. 搜索“结尾”，从大纲跳到“终点”。核对屏幕外的标题和正文，再请求导出并检查首段改动和最后一段同时存在。
4. 退出并重开，检查写回内容。区分取稿返回、生成打印内容、完成 PDF 和接收端打开文件的时刻。

[编辑器设备用例](../android/app/src/androidTest/kotlin/io/github/renakoni/marktextandroid/editor/)验证 Android 宿主与离线编辑器。正文渲染和分段策略在 [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) 维护。旧界面测量保留在[历史记录](../refs/large-document-performance-2026-07-14.md)，不同负载下的时间不能直接比较。
