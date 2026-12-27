# MarkText Android 排版与主题

在手机上打开文稿，长标题要读得全，首段要容易找到，编辑与阅读要保持同一套文字层级。默认浅色和深色仍为 Graphite Light 与 Cadmium Dark。用户可以在「设置 → 外观 → 模式 → 更多」选择 **Sea Glass**。

![Sea Glass 的文档首页、编辑器和系统键盘](docs/screenshots/typography/sea-glass.png)

## 文字与间距

正文沿用用户的字号、行高、字体、方向与行宽。下表单位为 CSS px，根字号 16px，系统默认缩放。标题增量取实际文稿栏宽的 2%，在 10–14px 之间变化。这里限制的是增量，正文和标题都能随系统继续放大。

| 文稿栏 | 正文 | H1 | H2 | H3 | H4 | H5 | H6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 手机 | 12 | 22 | 18 | 15 | 14 | 13 | 12 |
| 手机 | 16 | 26 | 22 | 19 | 18 | 17 | 16 |
| 手机 | 24 | 34 | 30 | 27 | 26 | 25 | 24 |
| 手机 | 32 | 42 | 38 | 35 | 34 | 33 | 32 |
| 700px 及以上 | 24 | 38 | 32.4 | 28.2 | 26.8 | 25.4 | 24 |

| 元素 | 尺寸与行为 |
| --- | --- |
| 顶栏 | 文件名 1rem、字重 600、行高 1.35。状态 0.75rem、行高 1.4。常规状态与文件名相隔 2px，放大文字后空间不足时独占下一行。长警告可换行。 |
| 正文 | 默认 16px、行高 1.6。段间距沿用 Muya 的 0.5em。普通段落尝试改善孤字，含手动换行标记的段落保留原换行。 |
| 标题 | 字重 700、行高 1.45。段前 1.1em、段后 0.4em，首个块为标题时去掉段前距。多行标题平衡换行，汉字保持自然字距。 |
| 操作 | 折叠、复制锚点各 48 × 48px。靠逻辑行尾排列，首行垂直居中。Ulysses 在两侧对称留位，保留标题居中。 |
| 栏宽 | 窄屏左右各留 16px，宽屏沿用 50px 栏内边距。用户设定的更窄栏宽优先。表格和代码块保留各自的滚动范围。 |
| 链接与引用 | 链接下划线偏移 0.16em。引用线在逻辑起始侧，文字内缩 1rem。任务项至少高 48px，有序列表缩进至少 30px 或 1.8em。 |
| 代码 | 行内代码为正文的 90%。围栏代码沿用用户的代码字体设置，语法色按代码底色复核，增删行还要叠加各自底色。 |

![同一份合成文稿的首屏和下半部，分别展示调整前和调整后](docs/screenshots/typography/page.png)

[查看 320px 小字、深色大字和 912px 宽栏对照](docs/screenshots/typography/scale.png)

[查看控件命中、焦点和读屏验收](docs/ACCESSIBILITY.md)

标题操作试过两侧各留一枚按钮、放在同一侧和让后续行占满宽度。常规主题采用行尾并排，换行后能沿正文起点往下读。居中标题仍需要左右对称的空间，因此 Ulysses 单独保留两侧布局。

普通段落用 `text-wrap: pretty` 改善末行孤字。手动换行的行尾空格会影响浏览器断行。在 210–360px 的逐像素比较中，全局应用该规则会在 51 个宽度上造成额外换行，排除带换行标记的段落后差异归零。

从右向左书写时，保留中文标点的完整宽度。用样文中的「沿河步道（1.8 km）🌿」测试 Chromium 149，在 250–399px 的标题文字栏内，原有 18 个宽度会空出首行。设置 `text-spacing-trim: space-all` 后，同一组宽度下首行都有文字，标题没有越界。

## 中文粗体与系统字号

以下来自同一个 Android 15 模拟器，WebView 124，屏幕宽 360 CSS px，正文栏 328px，行高 1.6。对照基线为 `27c5aaa`。记录的是排版盒高度，排除了上下外边距。

| 设置 | 实际正文 | H1 字号 | 行数 | H1 高度 |
| --- | ---: | --- | --- | --- |
| 16px，系统 100% | 16px | 30 → 26 | 2 → 2 | 84 → 75.4px |
| 32px，系统 100%，手动打开补偿标志 | 32px | 60 → 42 | 4 → 3 | 336 → 182.7px |
| 24px，系统 200%，深色 | 48px | 90 → 68 | 7 → 6 | 882 → 591.6px |
| 32px，系统 200% | 64px | 120 → 84 | 9 → 6 | 1512 → 730.8px |

![系统 100% 下强制补偿，以及系统 200% 使用原生粗体的前后对照](docs/screenshots/typography/android.png)

- **区分拥挤与重叠。** 在 32px、100% 样张中，原首行起点为 45.6px，后续行为 16px。原行距 84px，文字范围矩形高约 81.7px，未发现相邻矩形相交。新版所有行从 16px 开始，行距 60.9px，矩形高约 57.3px。范围矩形不能直接证明具体设备的字形笔画是否连在一起。
- **字重与回退。** 开发工具识别出 Open Sans 和 Noto Sans CJK SC，中文标题与正文粗体使用 700 字重。标题、表头与强调允许字重合成。已知存在字重钳制的厂商才会在启动时比较固定汉字的 400 与 700 墨量，检测不到加粗时保留描边补偿。标题描边上限 0.65px，嵌套粗体继承。正文粗体和表头上限 0.9px。检测不读取文稿。
- **控件按行框定位。** 本次 WebView 在 200% 时，84px 标题的定位长度 `1em` 仍为 42px，`1lh` 实测为 121.8px。按钮中心随行框移到 60.9px。旧版 WebView 缺少 `lh` 或 `cqi` 时使用字号估算与手机增量。不要再乘一次系统缩放。
- **设备边界。** 强制标志只验证描边路径。本次没有连接 MIUI 真机，仍需在受影响设备检查真实字重、笔画和输入法。复核时分别截取原生字重和补偿画面，记录 WebView 版本、实际字体及字号。

## 主题边界

1. [共享变量](src/styles/theme-tokens.css) 负责尺寸和文字角色。[编辑器覆盖](src/styles/editor-typography.css) 负责读写共用的布局。Muya 由编辑器按需加载，覆盖样式以宿主或块类为边界，保留原有折叠、选区和隐藏标记语义。
2. 每套主题在 [主题目录](src/styles/themes/) 用自己的 `data-theme` 声明同一组颜色变量，设置正确的 `color-scheme`。在 [主题清单](src/features/settings/themeCatalog.ts) 登记预览色，在 [主样式](src/style.css) 引入。专用 Prism 配色放在共享代码配色之后。
3. 普通文字、标题、链接、列表标记、代码和注释目标为至少 4.5∶1。文字选区使用链接色作底、纸色作字。选区与正文或代码底色的目标为至少 3∶1。透明色按背景合成后再量。标准参考 [WCAG 文字对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) 和 [非文字对比度](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)。
4. [Sea Glass](src/styles/themes/sea-glass.css) 用海蓝、青绿和弧形高光分组导航与格式命令，正文为不透明纸面。常驻栏只画静态渐变，浮层按支持情况启用背景模糊。减少透明度偏好会让浮层恢复实色。

![Solarized Light 和 Synthwave ’84 的选区，分别展示第一轮和定稿](docs/screenshots/typography/selection.png)

本轮还在 Chromium 的生产构建中读取了 34 套主题各 29 种 Prism 标记和 2 种嵌套 CSS 字符串的计算样式。将透明色与实际背景合成后，代码文字、选中文字、选区与代码底色的最小对比度分别约为 4.52∶1、4.59∶1、3.57∶1。数值仅覆盖这次抽取的角色与状态。

## 复核与交接

使用[合成样文](tests/e2e/helpers/typography.ts)。真实文稿、设备标识与本地路径无需进入样张。

- **编辑与阅读**　按上表检查 320、360、412px 和宽屏。在换行后的汉字前定位光标，插入文字，跟随系统切换深色后继续输入并撤销。切换阅读模式后复核标题、下划线、表格和原文。
- **键盘与链接**　窄屏核对六个默认工具，长工具列表需能滚到首尾。在软键盘上方检查浮层与选区。普通地址、显式链接都带下划线，行内代码中的网址保留原样。
- **首页、设置与辅助功能**　核对主题预览色、长文件名、长状态、标题操作焦点以及减少透明度。加载失败时保留重试和返回入口。下图的短视口用于复现键盘占位，文首另有启用 Gboard 的 Android 模拟器截图。
- **自动化**　[主题变量与对比度](src/styles/themeTokens.test.ts)、[手机排版](tests/e2e/mobile-typography.spec.ts)、[外观设置](tests/e2e/mobile-appearance-settings.spec.ts)、[栏宽](tests/e2e/mobile-editor-layout.spec.ts)、[主题画廊](tests/e2e/mobile-theme-gallery.spec.ts) 和 [Markdown 换行](tests/e2e/mobile-markdown-rendering.spec.ts) 覆盖主要回归。回退时按提交撤销配色、可选主题和排版，不清空用户偏好或草稿。

![短视口与加载失败状态对照](docs/screenshots/typography/states.png)

## 设计参考

- [iA Writer 的响应式排版](https://ia.net/topics/responsive-typography-the-basics) 与 [W3C 中文排版需求](https://www.w3.org/TR/clreq/) 提供了栏宽、字距、标点和换行的检查方向。具体尺度用同一篇中文样文实测。
- [Material 3 Expressive 的研究](https://design.google/library/expressive-material-design-google-research) 和 [Obsidian 移动端](https://obsidian.md/help/mobile) 提供了常用操作分组与键盘上方工具栏的参考。
- [Apple 材质指南](https://developer.apple.com/design/human-interface-guidelines/materials)、[Bear](https://blog.bear.app/2025/09/bear-is-now-com-paw-tible-with-new-oses-with-adapted-glassy-look/) 与 [Craft](https://www.craft.do/blog/craft-update-3-2-6) 展示了玻璃材质与写作界面的结合。Sea Glass 的弧形高光、纸色和图标配色由本项目 CSS 实现。
