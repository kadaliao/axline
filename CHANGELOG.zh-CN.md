# 更新日志

[English](CHANGELOG.md) · **简体中文**

axline（0.7.2 及以前叫 open-computer-use，命令是 `ocu`）的重要改动都记在这里。格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。1.0 之前，次版本号可能改动屏幕格式或工具行为，这类改动列在**变更**下。

## [未发布]

## [0.9.1] - 2026-12-15

截图里会有浮在窗口上面的面板。微信这类几乎不给辅助功能信息的应用，内置 agent 要靠它才能操作。

### 变更

- `axline run` 失败时会打印停下的原因（`failed: stuck: …`），不再只有耗时。
- 内置 agent 的规划模型会被告知 `click_visual` 自己会找到目标。以前它会先用 `read_visual` 反复问目标在哪个位置。

### 修复

- 截图（`screenshot`、`click_visual`、`read_visual`）里会有应用浮在窗口上面的面板和弹出菜单。微信的表情面板是一个独立窗口，以前不在图里，本该点表情的点击就落到了窗口的别处。
- `open_app` 和 `observe` 能用系统语言以外的名字找到应用：英文系统上用 `微信` 也能打开 WeChat。
- 屏幕没变化时，内置 agent 的规划模型重复提同一个问题（`read_visual`、`find_text`），会被告知答案已经有了。以前说的是这个操作“没有可见效果”，它就一直问到运行被停掉。

## [0.9.0] - 2026-12-15

这一版保护密码框和几个系统快捷键，新增用一条命令接入 agent 的 `axline setup`，发布包增加 Intel 版。0.7.1 和 0.8.0 的 arm64 版 `axline` 要求 macOS 26，这一版恢复到 macOS 13。

### 新增

- 支持 Intel Mac：每个版本都有 Apple 芯片用的压缩包（`macos-arm64`）和 Intel 用的（`macos-x86_64`），外加一个 `checksums.txt`。Homebrew 的 formula 从这一版起两种芯片都支持。Intel 版是交叉编译的，在 Rosetta 下检查过，没有在 Intel Mac 上跑过。
- 发布改由工作流构建：推送 tag 后跑 CI 的检查，留下一个草稿 Release 由维护者发布。`scripts/release.sh` 在维护者的 Mac 上也能构建同样的两个压缩包。见[发布流程](docs/releasing.zh-CN.md)。
- `AXLINE_DENY_APPS`：axline 绝不读取、绝不操作的应用，写名字或 bundle id，用于密码管理器和银行应用。对这些应用的
  `observe`、`open_app`、`open_url`，还没观察任何应用时的输入，以及落在它们窗口上的 `click_at` 和 `scroll` 都会被拒绝。
- `AXLINE_ALLOW_SYSTEM_KEYS=1` 放行“变更”里列出的快捷键和菜单项，留给确实需要这一步的任务。
- 通过 MCP 使用时，正在操作的应用退出后，回复会写明 `<app> quit: it is no longer running`，
  不再把下一个应用的屏幕当成什么都没发生一样给出来。
- `axline setup <客户端>` 把 MCP 服务注册到 Claude Code、Codex、opencode、Cursor、Claude Desktop 或 Gemini CLI，
  写的是正在运行它的这个 axline 的路径（Homebrew 装的写稳定的 `/opt/homebrew/opt/axline/bin/axline`）。
  它只改自己那一项，保留注释，先备份文件，问过再写，还会把本工具旧的 `ocu` 条目改名。不带参数的
  `axline setup` 列出各个客户端，以及每个是否接好了 axline。见 [MCP 接入](docs/mcp.zh-CN.md#接入你的-agent)。
- `axline guide` 打印给 agent 看的使用指南：MCP 服务的说明（和服务用的是同一份文字），再加上接入和排错。
- 一个 agent skill，`skills/axline/SKILL.md`，它找到二进制，再加载 `axline guide`：
  `npx skills add kadaliao/axline --skill axline`。
- `axline doctor` 和 `axline setup` 会说明跑的是哪个二进制；`PATH` 上的 `ocu` 是别的程序时给出警告。

### 变更

- 密码框列为 `SecureTextField`，框里有文字时标 `[filled]`，从不带值。以前它们列为 `TextField`，
  值是每个输入字符对应一个掩码字符，等于泄露了密码长度，`find_text` 也能搜到。
- 密码框有焦点时，不带 `ref` 的 `type` 会被拒绝：只有用 ref 指名才会往密码框里输入。带 ref 时只用键盘输入。
- `key` 拒绝锁屏（`ctrl+cmd+q`）、退出登录（`shift+cmd+q`）、打开“强制退出”（`option+cmd+escape`）
  和清倒废纸篓（`shift+cmd+delete`）的快捷键，多按修饰键也一样。`cmd+q` 仍然允许。`menu`、对已打开菜单里某一项的
  `press`，以及点在这种菜单项上的 `click_at`，会拒绝带这些快捷键的菜单项（任何语言），以及苹果菜单里的睡眠、
  重新启动、关机、锁定屏幕和退出登录；其中重新启动和关机有隐藏的替代项，会不经确认直接执行。
- 组合键里有不认识的修饰键名（`fn+cmd+q`）时会报错。以前会去掉这个修饰键照样发出去。
- `observe` `loginwindow` 或 `WindowServer` 时会说明它们是系统进程；observe 没有程序坞图标的应用时会说明它只在后台运行，
  不再说 “app not running”。
- 内置 agent 往密码框里输入的内容，在它的日志和步骤记录里会被抹掉，这样的运行也不进缓存。

### 修复

- 对已打开菜单里的菜单项使用 `click_at` 时，点到的就是这个菜单项。以前如果要先把窗口提到前面，菜单会被关掉，点击落在菜单下面的窗口上。
- 发布版的 `axline` 重新只要求 macOS 13，和 README 说的一致。0.7.1 和 0.8.0 的 arm64 版（只查了这两个）要求 macOS 26，因为它们用的 Bun 运行时取自构建机上的 Bun（Homebrew 按 macOS 26 编译的）；helper 不受影响。现在发布版用 Bun 官方发布的运行时，哪个可执行文件要求的 macOS 比 helper 新，构建就会停下。
- 规划模型的回复不是合法 JSON 时，内置 agent 会把这条回复发回去，让它重发。此前只是把同样的问题再问一遍，`deepseek-chat` 会给出同样的坏回复，任务以 `planner returned no JSON action` 结束。
- `install.sh` 遇到本身是链接、指向别处的目录时不再动它。把 `~/.local/share/ocu` 链接到 Homebrew 那份安装的机器上，0.8.0 的安装脚本会把 Homebrew 目录里的文件换成链接；现在它会说明这个目录由别处管理，`~/.local/share/axline` 是这种链接时也拒绝往里安装。

## [0.8.0] - 2026-12-14

项目改名为 axline，原来按 `ocu` 配好的环境继续可用。这一版还有：`wait` 操作，修掉 `press` 把点击发到别处的问题，以及 helper 的端到端测试。

### 新增

- `axline --version`（或 `axline version`）打印 `axline <版本> (<架构>, helper <路径>)`，`axline doctor` 第一行也打印这一行。bug 反馈里要填的就是它。
- 每个 PR 和每次推送到 `master` 都跑 CI：单元测试、类型检查、文档检查和 helper 构建，用 GitHub 托管的 Apple 芯片 Mac。
- `wait` 操作，可以单独用，也可以放进批量：`wait{text}` 等一段文字出现，加 `gone: true` 等它消失，`wait{ref, state}` 等一个元素变成可用、勾选或选中。它只做静默读取，应用或窗口还没出现时会继续读，超过 `timeout` 秒（默认 30，最多 120）就放弃并返回 `met: false`。内置 agent 的规划模型也能用它；`wait` 永远不算目标达成的证据。见[等待某个条件](docs/concepts.zh-CN.md#等待某个条件)。
- helper 的端到端测试：`bun tests/e2e/run.ts` 操作一个夹具应用，每种控件都有一个；每次操作后检查应用实际收到了什么，以及这次操作有没有抢焦点、有没有动指针。helper 现在还做不到的事标成预期失败，并写明由哪个计划来修。详见[参与贡献](CONTRIBUTING.zh-CN.md#端到端测试)。
- `docs/mcp.zh-CN.md` 里加了 opencode 的接法：`opencode mcp add`，以及 opencode 2.x（`mcp.servers`）和 1.x 的手动配置。

### 变更

- **项目改名为 axline**（原名 open-computer-use，命令 `ocu`）。另一个更大的项目 iFurySt/open-computer-use
  也安装一个叫 `ocu` 的命令，MCP 服务报的名字也一样，两者会冲突。现在命令是 `axline`，helper 是
  `axline-mac`，MCP 服务名是 `axline`，Homebrew formula 是 `kadaliao/tap/axline`，发布包是
  `axline-<tag>-macos-<arch>.tar.gz`，仓库是 `github.com/kadaliao/axline`。MCP 工具名和屏幕格式不变。
  原有的配置照常能用：
  - 没设 `AXLINE_*` 变量时，仍然读对应的 `OCU_*`；两个都设了，以 `AXLINE_` 为准。
  - 动作缓存搬到 `~/.cache/axline`：已有的 `~/.cache/ocu` 会在第一次用到时搬过去。
  - `install.sh` 装到 `~/.local/share/axline`，并链接 `~/.local/bin/axline`。发现旧的安装时，把里面的
    `ocu` 和 `ocu-mac` 换成指向新文件的链接，并让 `~/.local/bin/ocu` 指向 `axline`，所以写着旧路径的
    MCP 配置和脚本会运行新版本。别的东西一概不动，别的工具的 `ocu` 也不碰。
  - 以 `ocu` 运行时行为不变。stderr 是终端时，会在 stderr 上多打一行，提示已改名为 `axline`；`mcp` 模式下从不打印，也从不写到 stdout。

  迁移方法：脚本里改用 `axline`，把 `OCU_*` 变量改名为 `AXLINE_*`，用新路径和新名字重新注册 MCP 服务。
  见[从 ocu 迁移](docs/troubleshooting.zh-CN.md#从-ocu-迁移到-axline)。

- 版本号只写在 `core/package.json` 里，MCP 服务也从这里读。`scripts/release.sh` 的 tag 和它对不上时，在构建之前就会停下。

### 弃用

- `ocu` 这个命令名、`OCU_*` 变量、`~/.local/share/ocu` 和 `~/.cache/ocu`。它们现在还能用，以后的版本可能会去掉。

### 修复

- `press` 不会再发出可能落进别的窗口的点击。辅助功能的按下送不到时，用来代替它的点击现在会先把应用带到前面，只在那个位置上确实是元素自己的窗口时才发出，回复里会写明（`"via":"click"`），之后把指针放回原处。元素被别的东西挡住时，`press` 和 `open` 会拒绝执行，错误里说明是什么挡住了它，什么也不发送。以前这个点击直接发到元素所在的位置，不管那里最上面是哪个窗口，而且指针留在点击处。
- 会弹出模态对话框的按钮只按一次。这种对话框开着时，辅助功能的按下会超时，`press` 把它当成失败，又真的点了一次按钮。
- 在访达以外的分栏浏览器（`NSBrowser`）里对条目用 `press`，现在通过辅助功能选中它，不用点击。
- 在长表格或长列表里用 `find_text`，返回的是找到的那一行。以前可能返回表格的前 30 行，里面没有要找的那行。

## [0.7.2] - 2026-11-16

重跑基准测试时发现的可靠性修复：helper 的一个崩溃，以及内置 agent 的三种出错方式（提前结束、按错元素、原地打转）。

### 修复

- 元素报出的坐标是 NaN 或无穷大时，helper 不再崩溃（在系统设置切换页面时遇到过）。
- 目标里第二步的名字没加引号时（比如一个叫 `inner-x1` 的文件夹），内置 agent 不会再在做完第一步后就接受 `done`。
- 规划模型抄错 ref 时不会再按到别的元素：`press` 和 `open` 步骤现在要写出元素的标签，内置 agent 会拿它和 ref 对照。屏幕上只有一个元素是这个标签，就按那个；否则拒绝这一步，让规划模型重新看。
- 规划模型反复发送一个没有效果的操作时，提示会更直接；连续四轮还这样，任务就停下，不再一直跑到步数上限。
- 在“打开”或“保存”面板里，规划模型会用路径直达文件夹（`cmd+shift+g`），不再一层层点侧边栏：原来要 10 到 15 次规划模型调用，现在 2 次。

### 变更

- `docs/benchmarks.md` 只保留和 agent-desktop 的对比（改成了一张图，README 里也放了）以及基准测试的运行方法。
- 基准测试会关掉自己打开的 Safari 标签页，检查结果前会等还在加载的页面，在英文系统上也能正常清理。

## [0.7.1] - 2026-11-16

修了 `open` 的一个问题，加了 Homebrew formula，并重跑了和 agent-desktop 的对比：同一个模型跑同样的四个任务，ocu 用了 84 秒、29 次工具调用、27 万输入 token，agent-desktop 用了 173 秒、73 次调用、214.5 万 token。详见[基准测试](docs/benchmarks.zh-CN.md#和-agent-desktop-对比)。

### 新增

- `brew install kadaliao/tap/ocu`（Apple 芯片）。
- 用 0.7.0 重跑的 agent-desktop 对比，写进了 `docs/benchmarks.md` 和 README。访达任务里，ocu 从 22.6 秒、6.5 次工具调用外加一张截图，变成 9.4 秒、3 次调用、不用截图。

### 修复

- 对没有自带打开动作的行（比如活动监视器里的进程）用 `open`，现在会双击它。以前发的是 cmd+down，只有文件列表才认。

## [0.7.0] - 2026-11-16

访达里的文件在每种视图下都能选中和打开，项目也有了中英文文档。在 5 个文件视图任务上，内置 agent 从 3/5 通过、每个任务 12.0 秒、10.4 次规划模型调用，变成 5/5 通过、3.6 秒、2.8 次调用。

### 新增

- 新操作 `open{ref}`：相当于双击文件、文件夹或行，打开文件或进入文件夹。访达的四种视图和“打开”“存储”面板里都能用。
- 访达分栏、图标和画廊视图里的文件列为 `Cell "名称"`。以前分栏视图把它们列成文本框，另外两种视图根本不列。
- MIT 许可证。
- 中英文文档：更短的 README，以及 `docs/` 下的概念、MCP 接入、内置 agent、配置、故障排查、架构、基准测试和发布流程。
- 贡献指南、安全政策、行为准则、issue 和 PR 模板，以及给编程 agent 看的 `AGENTS.md`。
- `docs/benchmarks.md` 里加了和 agent-desktop 的对比；新增路线图，`docs/plans/` 下每项工作一份计划。
- `scripts/check-docs.ts`：检查每篇文档都有对应的中文版，并且相对链接和锚点都能找到。

### 变更

- 在访达的分栏、图标和画廊视图里，对文件 `press` 会选中它，和列表视图一致，`extend` 也能用。以前它报告成功，实际什么都没发生。
- 对选不中的行或文件 `press`，会退回到真实的鼠标点击。
- 发布包里也带上 `README.zh-CN.md` 和 `LICENSE`。

## [0.6.0] - 2026-11-10

提速版本。内置 agent 跑 22 个基准任务全部通过，每个任务约 4 秒、2 次规划模型调用；0.5.0 是 20/22 通过、9.8 秒、4 次调用。详见[基准测试](docs/benchmarks.zh-CN.md)。

### 新增

- 元素带上了状态（`[checked]`、`[mixed]`、`[selected]`、`[disabled]`）和值（`= "…"`），调用方不用再截图看复选框。
- 读屏会报告打开的对话框或表单，并把它的控件排在最前面。对话框打开或关闭时，`act` 的回复会说明。
- 小改动之后，MCP 的 `act` 回复只列出变化的行（`+` 新出现，`~` 有变化，`-` 已消失）。
- 内置 agent 可以用 `done` + `expect` 结束，在屏幕上本地检查，不用再调一次规划模型。
- 访达的「前往」菜单一步打开常用文件夹。
- `bench/perf.ts` 和 `bench/mcp-perf.ts` 不经过模型，直接测 helper 和 MCP 服务；agent 基准测试会报告规划模型调用次数和各阶段耗时。

### 变更

- ref 稳定了：同一个元素在多次读屏之间保持同一个 ref，ref 不会被别的元素复用。已经消失的 ref 会返回 `unknown ref`。
- ref 从 `e101` 开始，不再每次回复都重新编号。MCP 调用方可能收到变化列表而不是整屏，服务说明里讲了这两种情况。
- 后续步骤不依赖新屏幕时，agent 的批量操作可以越过屏幕变化继续执行。

### 性能

- 每个元素只需一次辅助功能往返；覆盖层不再拖慢操作；固定的 sleep 改成了条件检查。一次点按从 174 ms 降到 3 ms。
- 截图在进程内完成并缩放（不再调用 `screencapture` 或 `sips`）。
- 统一的等屏幕稳定逻辑，重复读取时不打扰界面。
- 规划模型回复之后，Jev 完成判断不会再多等几秒。

### 修复

- 不带 ref 的 `type` 通过辅助功能把文字插入当前聚焦的原生输入框，并会等输入框获得焦点。在访达里按 cmd+shift+n 之后立刻给新文件夹命名，现在可以了。
- `open_app` 和 `open_url` 等打开的应用真正到前台才返回，批量里后面的按键能送到它那里。
- 屏幕锁定时拒绝所有操作。以前按键会打到登录框里。
- 会自己动的滑块不再让屏幕一直等不到稳定。
- 屏幕变化之后的 `tab` 会先看一眼新屏幕。

### 已知限制

- 访达分栏视图和图标视图里的项目不能用 `press` 打开，改用「前往」菜单或 `open_url`。
- 不暴露页面内容的 Electron 应用里，网页点击还没验证过。

## [0.5.0] - 2026-11-03

### 新增

- MCP 服务说明，讲清楚 observe → act 的循环。
- `act` 的回复会概括变化。
- 不需要模型 key 的 `screenshot` 工具。可选工具在配置好 key 之前不显示。
- 读屏会列出应用的其他窗口。

### 变更

- 屏幕内容更精简，等屏幕稳定的时间更短。

### 修复

- 页面加载往往晚开始，所以 MCP 服务等更久才报告 `did not change`。
- 会把读取的窗口带到前台。
- 从 Electron 宿主启动的 Electron 应用不会再一启动就退出。

## [0.4.3] - 2026-11-03

### 修复

- 网页内容（Electron 应用、浏览器）里的元素改用真实点击，因为这些应用会忽略辅助功能的点按。
- 操作没有任何效果时，会告诉 MCP 调用方。

## [0.4.2] - 2026-11-03

### 修复

- 缺少辅助功能权限时如实报告，并请 macOS 弹出授权提示。
- 在 GUI 宿主里，MCP 服务会从登录 shell 借用模型 key。
- 发给 helper 的请求会超时，不会一直卡住。
- 安装脚本会给装好的二进制重新签名。

## [0.4.0] - 2026-11-02

### 新增

- 独立的发布构建（单文件可执行 + helper，不需要装 Bun）和安装脚本。
- DeepSeek Harness 作为 MCP 宿主的接入方法。

## [0.3.0] - 2026-11-02

### 新增

- MCP：按名字指定应用，一次 `act` 批量执行多个操作。
- `ocu doctor`。
- 动作缓存，参数从目标里提取。

### 修复

- 长列表只保留可见的行。
- 针对 Safari 阅读器模式的提示。

## [0.2.0] - 2026-11-02

### 新增

- 用视觉模型做截图兜底：`click_visual` 和 `read_visual`。
- `note` 和 `find_text` 操作。
- 防止在两个操作之间来回切换的保护。
- 更难的基准测试任务。

## [0.1.0] - 2026-11-02

第一个版本：以辅助功能为主的 macOS computer-use agent，包含 Swift helper、TypeScript core、命令行和 MCP 服务。

[未发布]: https://github.com/kadaliao/axline/compare/v0.9.1...HEAD
[0.9.1]: https://github.com/kadaliao/axline/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/kadaliao/axline/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/kadaliao/axline/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/kadaliao/axline/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/kadaliao/axline/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/kadaliao/axline/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/kadaliao/axline/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/kadaliao/axline/compare/v0.4.3...v0.5.0
[0.4.3]: https://github.com/kadaliao/axline/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/kadaliao/axline/compare/v0.4.0...v0.4.2
[0.4.0]: https://github.com/kadaliao/axline/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kadaliao/axline/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kadaliao/axline/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kadaliao/axline/releases/tag/v0.1.0
