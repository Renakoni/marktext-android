# 长文档编辑、搜索与目录

## 用户可见的行为

长文稿的首屏出现后可以直接编辑。普通输入保留 Muya 的逐帧提交，保存、分享和退出仍可同步提交待处理的操作。导出的 Markdown 来自完整文稿，即使末段还没有进入页面。全选从当前段扩大到全文时，选区会到达真正的末尾。

输入查找词后，计数位在等待时显示省略号。文字继续变化时，只执行最后一次查找。结果以完整文稿为准，旧查询在关闭或换稿时失效。按 Enter 主动导航仍可要求立即查找全文。此时可能同步创建剩余内容，全文替换也需要完整结果。

目录每次显示至多 100 个可见标题。顶部可以直接选择范围，前后翻页按钮在列表两端。键盘在列表内按 Home、End 可到首尾。折叠改变可见序号，重复标题仍按原块标识和同一修订定位。打开目录会显示当前标题所在范围。目录打开后若正文发生结构变化，选择旧目标会关闭目录，用户可再打开查看新目录。

续读卡片只在原文匹配且用户尚未开始操作时出现。点按后才挂载尚未出现的目标并展开遮挡它的折叠章节。切稿、编辑、切换界面或用户开始滚动会取消旧定位。

| 原目录 | 分页目录 | 末页 | 320 像素窄屏 |
| --- | --- | --- | --- |
| ![原目录](screenshots/large-document/outline-before.png) | ![选择标题范围](screenshots/large-document/outline-after.png) | ![最后 49 个标题](screenshots/large-document/outline-last.png) | ![窄屏选择范围](screenshots/large-document/outline-narrow.png) |

标题和页码放不下时，范围选择器会在标题下方另起一行，给折叠和关闭按钮留出空间。参见 [320 像素德语界面](screenshots/large-document/outline-narrow-de.png)。

## 复测

从项目根目录依次运行。没有本地 `git mt` 别名时，用 `pnpm install --frozen-lockfile` 安装，后续命令从 `pnpm` 开始执行。脚本启动本机预览服务，使用独立的临时 Chromium 上下文和合成草稿，不连接手机。两棵树使用相同版本的探测脚本。基线可以单独构建，再把它的生产包目录作为第一个参数传入。

```powershell
git mt install
git mt pnpm exec playwright install chromium --only-shell
git mt pnpm exec vite build
git mt pnpm exec node scripts/probe-browser-large-document.mjs dist
```

默认跑全部样本。每份都有一个标题、可编辑的首段和用于搜索的末尾标题。最后一个命令可在生产包目录后列出样本名。

| 样本 | 首尾以外的正文 |
| --- | --- |
| `short`、`paragraph` | 短句、196608 字符的单段 |
| `headings`、`list` | 10000 个二级标题、一个含 3000 项的列表 |
| `quotes`、`table` | 400 组四层引用、256 列表格 |
| `math` | 500 段，每段两个行内公式 |
| `image`、`image2m` | 约 188 KiB、2 MiB 的内嵌 SVG 文稿。用注释扩大同一张 2×2 图片，只考察文本体积，不代表高分辨率解码成本 |

下例把不同结构补齐至相同的 UTF-8 字节数。补齐使用独立的 ASCII 段落。改变目标字节数时，实际测试的结构保持一致。设置草稿数只增加短稿，活动文稿不变。

```powershell
pwsh -NoProfile -Command {
  $env:TARGET_BYTES = '262144'
  $env:DRAFTS = '1'
  git mt pnpm exec node scripts/probe-browser-large-document.mjs dist headings paragraph list quotes table math image
  $env:DRAFTS = '32'
  git mt pnpm exec node scripts/probe-browser-large-document.mjs dist headings
}
```

每个样本先用全新浏览上下文打开，再在同一页面重新导航一次。冷、热指浏览器上下文和资源缓存，未模拟 Android 进程冷启动。输出为每次打开一行的 JSON。相同版本、机器、语言和构建模式下交替复跑，分开报告冷、热两组。样本少时只报告实测值或中位数和范围。

| 记录项 | 测量边界 |
| --- | --- |
| `bytes`、`drafts`、`blocks` | 合成文件的 UTF-8 字节数、保留草稿数、解析后顶层块数 |
| `read`、`decode`、`parse` | 浏览器内存 File 读取、TextDecoder 解码、同配置单独重解析的耗时。未测 Android 文件提供方的 I/O |
| `home` | 从页面导航到首页能找到目标稿 |
| `visible`、`ready`、`mounted` | 从打开文稿到首个有布局的动画帧、首段可以放置光标、所有块已附加。同步挂载时第三项会早于第一项 |
| `keyFrame`、`exported` | 键盘事件到下一动画帧、从打开文稿到首次输入后立刻提交并读取全文 |
| `pendingAtInput`、`pendingAtExport` | 输入、读取全文的瞬间是否仍在后台挂载 |
| `search`、`longestTask`、`syncMount` | 填写末段查询至准确计数、该段时间内观测到的最长主线程长任务、同步补齐全文的累计耗时。长任务为 0 表示未观测到 50 毫秒以上的任务 |
| `outline`、`rows` | 从选择目录到首行可见、实际渲染的标题行数。包含原有的视口稳定等待 |
| `saved` | 从按键到浏览器本地草稿写入返回，含约一秒的自动保存等待 |
| `reads`、`serializations` | 从编辑器出现到打开目录的全文读取与序列化次数，排除最后的校验读取 |
| `heap` | 每 50 毫秒及挂载结束、打开目录时采集的 JavaScript 堆使用量最大值，单位为字节。可能漏掉瞬时峰值，未计入 DOM、GPU 和进程总内存 |

采样结束后，脚本重新解析原稿，按同一套 Markdown 规则序列化并补入首段输入的 `X`，得到预期全文。另从已挂载的各个块重新生成全文。两者、立即导出、最终读取和本地保存的值必须逐字相同，避免只读到同一份缓存。

时间单位均为毫秒，各段可能重叠。设置 `WAIT_FOR_MOUNT=1` 会先等待后台挂载完成再搜索，可单独复查自然挂载，不能把该组的搜索耗时与立即查询直接相减。
