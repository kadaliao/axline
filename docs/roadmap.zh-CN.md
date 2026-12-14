# 路线图

[English](roadmap.md) · **简体中文**

axline 接下来往哪走、按什么顺序做。每一项在 [plans/](plans/README.md) 里都有一份计划，写到一个会话就能照着实现的程度。计划是英文的工作文档。

- [定位](#定位)
- [不能丢的东西](#不能丢的东西)
- [向别的项目学什么](#向别的项目学什么)
- [计划列表](#计划列表)

## 定位

axline 是让调用方花最少轮数和 token 的 macOS 操作层，外加一个能用任意兼容 OpenAI 接口模型的内置 agent。

[agent-desktop](https://github.com/vercel-labs/agent-desktop) 覆盖面更广：三个平台、75 个 MCP 工具、会话、trace、沙箱、C 库，背后还有一个大团队。axline 不去拼覆盖面。在 [2026-11-16 的对比](benchmarks.zh-CN.md#和-agent-desktop-对比)里，同一个模型做同样的任务，用 axline 大约只花一半时间、三分之一的工具调用、十分之一的输入 token，两边每次都做对了。下面的计划要守住这个优势，同时补上对比里暴露的短板。

[Orca](https://github.com/stablyai/orca) 的 `orca computer` 在思路上和 axline 最接近：一个命令行工具，把辅助功能树读成文字，默认在后台执行操作，并检查每个操作的效果。它是一个更大的应用的一部分，支持三个平台。还没有和 axline 跑过对比；它做得更好的地方列在下面。

## 不能丢的东西

这几条是设计的根基，任何计划都不能拿它们去换。

- **一次调用既做事又看结果。** `act` 的回复会说明变了什么，调用方很少需要再单独看一次。
- **工具面要小。** 核心只有三个 MCP 工具。agent-desktop 的 75 个工具定义，每次请求都要多带约 4.2 万字符。新能力加成现有工具里的动作或字段。
- **小模型也能看懂的文字。** 每个元素一行，回复简短，并直接写明哪些 ref 还有效。
- **用数据说话。** 每个改动前后都要跑 `core/bench/` 和对比基准。

## 向别的项目学什么

每份计划都写了这些项目怎么做，并链接到出处的代码或文档。它们的许可证都允许移植（agent-desktop 是 Apache-2.0；Orca、cua-driver、Peekaboo、ghost-os、macbeth 和 native-devtools-mcp 是 MIT），不过计划里描述的是做法；真要移植代码，要保留原来的版权声明。

### 向 agent-desktop 学

| 方面 | 它怎么做 | 计划 |
| --- | --- | --- |
| 打开项目 | 点击是一串回退步骤（带选中检查的 AXPress、AXOpen、通过容器选中……） | [03](plans/03-open-items.md) |
| 测试 | 一个夹具应用，每个控件都会报告自己被做了什么，用来做确定性的端到端测试 | [04](plans/04-fixture-app.md) |
| Electron | 打开 Chromium 的辅助功能树（`AXManualAccessibility`）；密集窗口先看骨架再逐块展开 | [05](plans/05-electron-and-dense-apps.md) |
| 焦点 | 默认在后台操作；只有获准时才用真实输入，从不悄悄回退 | [06](plans/06-background-operation.md) |
| 安全 | 从不读取密码框的值；拒绝操作部分系统进程 | [07](plans/07-safety.md) |
| 安装 | 一行命令安装，两种芯片都有构建，附校验和 | [08](plans/08-distribution.md) |
| 结果 | 每个操作都有送达结果（已验证、未验证、未送达），错误码附带能否重试 | [09](plans/09-delivery-and-errors.md) |
| 界面层 | 右键菜单、弹出框、菜单栏图标、窗口 id | [10](plans/10-surfaces-and-windows.md) |
| 等待 | 等文字出现、元素状态或事件 | [11](plans/11-waits.md) |
| Trace | 带脱敏的 JSONL trace | [12](plans/12-traces.md) |
| 命令行 | 每个命令都能在 shell 里用，并支持会话 | [13](plans/13-cli-sessions.md) |

### 向 Orca 和其他项目学

| 方面 | 谁 | 怎么做 | 计划 |
| --- | --- | --- | --- |
| 焦点 | [Orca](https://github.com/stablyai/orca)、[cua-driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) | 默认在后台操作，鼠标和键盘输入也是：事件直接投给应用进程并标上目标窗口，WebKit 内容临时设成主窗口。会在用户面前弹出菜单或对话框的后台操作直接拒绝；只有用户同意才切到前台 | [06](plans/06-background-operation.md) |
| 密集窗口 | Orca | 按文字搜索整棵树，结果可以直接操作；在读取被截断的地方做标记；把很长的浏览器标签栏收起来 | [05](plans/05-electron-and-dense-apps.md) |
| 结果 | Orca | 每个操作之后读回输入的文字、开关状态和滚动位置；禁用或被遮住的元素在发送任何输入之前就拒绝；每个错误码都写明下一步怎么做 | [09](plans/09-delivery-and-errors.md) |
| 安全 | Orca、agent-desktop | 锁屏、退出登录、打开“强制退出”、清倒废纸篓的快捷键默认拒绝，明确允许才放行 | [07](plans/07-safety.md) |
| 信息稀少的窗口 | [Peekaboo](https://github.com/openclaw/Peekaboo)、[macbeth](https://github.com/wende/macbeth)、[native-devtools-mcp](https://github.com/vectora-foundry/native-devtools-mcp) | 用苹果的 Vision 框架从窗口截图里识别文字和位置：在本机、离线、不要模型 key | [14](plans/14-local-ocr.md) |
| 截图 | [ghost-os](https://github.com/ghostwright/ghost-os)、Peekaboo、Orca | 在图上标编号，调用方选编号，不用自己算坐标；可以选尺寸和 JPEG | [14](plans/14-local-ocr.md) |
| 输入 | Orca、ghost-os | 拖动、悬停、右键、中键和带修饰键的点击，元素自带的辅助功能动作，长文本用粘贴 | [15](plans/15-pointer-and-paste.md) |
| 接入 | Orca、[iFurySt/open-computer-use](https://github.com/iFurySt/open-computer-use) | 每个客户端一条命令就能注册服务；一个 skill，入口文件去加载和已安装版本一致的使用指南 | [16](plans/16-client-setup-and-skill.md) |
| 测试 | Orca | 一个基准测试，围绕一个哨兵窗口每隔几毫秒采样焦点、指针和剪贴板（目前只有 Linux 和 Windows） | [01](plans/01-vs-benchmark.md) |

不照搬的：

- 一个动词一个工具或命令：agent-desktop 的 75 个工具和每条回复外面那层 JSON，Orca 分开的 `click`、`set-value`、`type-text`、`press-key`、`hotkey`、`paste-text`、`drag` 等命令，ghost-os 的 29 个工具。axline 保持三个核心工具，新能力加成动作和字段；
- 私有 API 的元素 token：axline 在一个 helper 进程里保持 ref 有效（Orca 只用远程 token 去找其他桌面空间里的窗口；计划 06 把它列为可选）；
- 通过 Chrome DevTools 访问 Electron 应用；
- Windows、Linux 和 C 库，agent-desktop、Orca 和 cua-driver 都有；
- 本地定位模型（ghost-os 要下载一个 3 GB 的模型）：文字识别不用下载就能覆盖文字，其余的交给 `click_visual`；
- 演示学习和可分享的“配方”（ghost-os）。观察用户操作需要“输入监控”权限和事件监听，录下来的步骤按角色和标签找元素，标签跟用户的语言和应用版本走，换一台 Mac 很少还能用。axline 的动作缓存已经能重放重复的目标。有一小块也许值得顺手做：改 `cli.ts` 时加一个 `axline cache show`，把缓存任务的步骤打印出来，让用户看清楚会重放什么。

## 计划列表

按实现顺序排列。

| # | 计划 | 优先级 | 依赖 | 状态 |
| --- | --- | --- | --- | --- |
| 01 | [可复现的对比基准](plans/01-vs-benchmark.md) | P0 | – | 计划中 |
| 02 | [CI 和版本命令](plans/02-ci-and-version.md) | P0 | – | 已完成 |
| 03 | [在访达和文件视图里打开项目](plans/03-open-items.md) | P0 | (01) | 已完成 |
| 04 | [夹具应用和本地端到端测试](plans/04-fixture-app.md) | P1 | – | 已完成 |
| 05 | [Electron 应用和密集窗口](plans/05-electron-and-dense-apps.md) | P1 | (01, 04) | 计划中 |
| 06 | [不抢焦点地操作](plans/06-background-operation.md) | P1 | 04, 01 | 计划中 |
| 07 | [密码框和受保护的应用](plans/07-safety.md) | P1 | 04 | 计划中 |
| 08 | [Homebrew 和 Intel 构建](plans/08-distribution.md) | P1 | 02 | 进行中 |
| 14 | [用本地文字识别读信息稀少的窗口](plans/14-local-ocr.md) | P1 | (05, 01) | 计划中 |
| 16 | [客户端接入和 agent skill](plans/16-client-setup-and-skill.md) | P1 | (08) | 计划中 |
| 09 | [逐个操作的结果和错误码](plans/09-delivery-and-errors.md) | P2 | 04, 03 | 计划中 |
| 10 | [右键菜单、弹出框、菜单栏图标、多窗口](plans/10-surfaces-and-windows.md) | P2 | 04 | 计划中 |
| 15 | [拖动、悬停、其他点击、元素动作和粘贴](plans/15-pointer-and-paste.md) | P2 | 10, (06, 04) | 计划中 |
| 11 | [等待某个条件](plans/11-waits.md) | P2 | (04) | 已完成 |
| 12 | [Trace 记录](plans/12-traces.md) | P2 | 07 | 计划中 |
| 13 | [在 shell 里使用 axline](plans/13-cli-sessions.md) | P3 | 09 | 计划中 |

括号里的依赖是有帮助但不强制。怎么领一份计划、做完要更新哪些地方，见 [plans/README.md](plans/README.md)。

计划 14 到 16 来自和 Orca 等项目的对比。14 排在 05 后面，因为打开 Chromium 的辅助功能树之后，信息稀少的窗口可能会变少，这样才知道文字识别到底要解决哪些窗口；它排在 09 前面，因为对没有视觉模型 key 的调用方，它的收益最大。16 很小，又对每个新用户都有用，所以安装方式（08）定下来就做。15 要用到 10 的右键菜单，需要它的场合也最少，所以排在 10 后面。
