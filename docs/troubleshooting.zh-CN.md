# 故障排查

[English](troubleshooting.md) · **简体中文**

先跑 `axline doctor`，要在运行 axline 的那个应用里跑。它先说明跑的是哪个二进制，再检查辅助功能、屏幕录制权限，以及规划模型、Jev 和视觉模型的 key 能不能用。

- [权限](#权限)
- [安装与启动](#安装与启动)
- [从 ocu 迁移到 axline](#从-ocu-迁移到-axline)
- [MCP](#mcp)
- [回复里的错误](#回复里的错误)
- [已知限制](#已知限制)
- [报告 bug](#报告-bug)

## 权限

**"Accessibility: not granted"（没有辅助功能权限）。** 在 系统设置 > 隐私与安全性 > 辅助功能 里，给启动 axline 的那个应用打勾，然后退出并重新打开它。命令行下是你的终端。MCP 下是宿主应用：Claude Desktop、Cursor、DeepSeek Harness，或者运行 Claude Code、Codex、opencode 的终端。

**权限给了，但读不了某个应用。** `doctor` 会打印出错误。常见原因是屏幕锁着，或者应用还在启动。

**"Screen Recording" 检查失败。** 只有 `screenshot`、`click_visual` 和 `read_visual` 需要屏幕录制权限。在同一个设置页打开它（系统设置 > 隐私与安全性 > 录屏与系统录音，旧版 macOS 叫「屏幕录制」），再重新打开应用。

## 安装与启动

**`axline: command not found`。** 安装脚本会建一个 `~/.local/bin/axline` 链接。把 `~/.local/bin` 加进 `PATH`，或者直接运行 `~/.local/share/axline/axline`。

**axline 一启动就被杀掉（exit 137）。** 已签名的可执行文件被原地覆盖后，macOS 会把它杀掉。用 `install.sh` 安装，它会先删掉旧文件、再给新文件签名，不要直接拷过去覆盖。

**"bad CPU type in executable"。** 下载的压缩包是给另一种 Mac 的。按 `uname -m` 选：Apple 芯片用 `macos-arm64`，Intel 用 `macos-x86_64`。（x86_64 版在 Apple 芯片上能靠 Rosetta 运行，但第一次启动要等 Rosetta 转译，大约 20 秒。）

**0.8.0 在 macOS 13 到 15 上启动不了（Apple 芯片）。** 它的 `axline` 误按 macOS 26 构建了，`vtool -show-build "$(which axline)"` 会显示 `minos 26.0`。之后的版本按 macOS 13 构建；下一版出来之前，请[从源码构建](../README.zh-CN.md#从源码构建)。

**"helper not built"**（源码仓库）。在 `mac/` 里运行 `swift build -c release`。

**"axline-mac did not answer … within 20s"。** 正在读的应用没有响应。等它恢复响应再试，或者调大 `AXLINE_CALL_TIMEOUT_MS`。

## 从 ocu 迁移到 axline

axline 在 0.7.2 及以前叫 open-computer-use，命令是 `ocu`。改名是因为另一个项目 iFurySt/open-computer-use 也安装一个 `ocu` 命令，MCP 服务报的名字也一样。为 `ocu` 做的配置照常能用；下面是改了什么，以及想迁移时怎么做。

| 以前 | 现在 |
| --- | --- |
| `ocu` | `axline` |
| `ocu-mac` | `axline-mac` |
| `~/.local/share/ocu`、`~/.local/bin/ocu` | `~/.local/share/axline`、`~/.local/bin/axline` |
| `brew install kadaliao/tap/ocu`、`/opt/homebrew/opt/ocu/bin/ocu` | `brew install kadaliao/tap/axline`、`/opt/homebrew/opt/axline/bin/axline` |
| `OCU_*` 变量（`OCU_API_KEY`、`OCU_OVERLAY`……） | `AXLINE_*`（`AXLINE_API_KEY`、`AXLINE_OVERLAY`……） |
| `~/.cache/ocu/actions.json` | `~/.cache/axline/actions.json` |
| MCP 服务名 `open-computer-use` | `axline` |

MCP 工具名（`observe`、`act`……）和屏幕格式都没变。

**照常能用的东西。**

- **变量。** 没设 `AXLINE_*` 时，仍然读对应的 `OCU_*`；两个都设了，以 `AXLINE_` 为准。属于模型服务商的 key 名（`DEEPSEEK_API_KEY`、`STEPFUN_API_KEY`……）不变。
- **动作缓存。** axline 第一次用到缓存时，如果 `~/.cache/axline` 还不存在，就把 `~/.cache/ocu` 搬过去。新文件夹已经存在的话，旧的原样留着。
- **安装目录。** `install.sh` 装到 `~/.local/share/axline`。发现旧的安装（`~/.local/share/ocu`，或者设置了的 `OCU_HOME`）时，把它当年放进去的 `ocu` 和 `ocu-mac` 换成指向 `axline` 和 `axline-mac` 的链接，所以写着 `~/.local/share/ocu/ocu` 的配置会运行新版本。那个文件夹里别的东西一概不动，文件夹本身也不删；确认没有东西再用它之后，自己删掉。
- **`ocu` 命令。** 如果 `~/.local/bin/ocu` 原来是指向旧安装的链接，或者旧安装还在但它不存在，安装脚本会让它指向 `axline`。如果它属于别的程序，就不动它，并提示一句。全新安装不会创建 `ocu`。以 `ocu` 运行时 axline 行为不变；stderr 是终端时会在那里多打一行提示。`mcp` 模式下不多打任何东西，也从不写到 stdout。

**迁移步骤。**

1. 脚本里把 `ocu` 换成 `axline`。
2. 在 shell 配置和 MCP 配置的 `env` 里，把 `OCU_*` 变量改名为 `AXLINE_*`。
3. 用新路径和新名字重新注册 MCP 服务，比如在 Claude Code 里：

   ```sh
   claude mcp remove ocu
   claude mcp add axline -- ~/.local/share/axline/axline mcp
   ```

   JSON 或 TOML 配置里，把 `command` 改成新路径，把服务的键名（`"ocu"`、`[mcp_servers.ocu]`）改成 `axline`；对它认识的客户端，`axline setup <客户端>` 会替你改，条目里的 `env` 保留。各客户端的格式见 [MCP 接入](mcp.zh-CN.md#接入你的-agent)。宿主按这个键名给工具命名（Claude Code 的 `mcp__ocu__act` 会变成 `mcp__axline__act`），权限列表里写了这些名字的，也要一起改。
4. Homebrew：`brew install kadaliao/tap/axline`，MCP 的 command 改用 `/opt/homebrew/opt/axline/bin/axline`。
5. 确认没有东西再用它们之后，删掉 `~/.local/share/ocu`、`~/.local/bin/ocu` 和 `~/.cache/ocu`。

如果 `PATH` 上的 `ocu` 不是 axline（`ocu --version` 的输出不以 `axline` 开头），还在调用 `ocu` 的配置会跑到别的程序上，按上面的步骤迁移。`axline doctor` 和 `axline setup` 遇到这样的 `ocu` 会给出警告，setup 还会列出调用它的条目；这些条目它不动，因为它们可能本来就是给那个程序用的。

## MCP

**agent 里没有 axline 的工具。** 这个客户端里没注册服务，或者注册之后还没重启。`axline setup` 列出各个客户端，以及每个是否接好了 axline；`axline setup <客户端>` 把它加上。然后开一个新会话（命令行 agent），或者退出再重新打开应用（Claude Desktop、Cursor）。

**配置里跑的是另一个 axline。** 如果某个客户端的条目写的是别的二进制，比如换成 Homebrew 之后的旧安装，`axline setup` 会显示 `axline runs <路径>`。用你想要的那个 axline 运行 `axline setup <客户端>`；它打印的头几行（`axline doctor` 里也有）说明了是哪个二进制。

**setup 说配置文件 "does not parse"。** 读不全的文件它从不改写。把它指出的那一行改好，或者把文件挪开让 setup 新建一个，再跑一次。条目的写法它改不了时（比如 TOML 的内联表），它会说明要手动改什么。

**没有 `click_visual`、`read_visual` 或 `run_task`。** 这几个工具要设了对应的 key 才会出现。GUI 应用拿不到你 shell 里的变量，服务会尽量从登录 shell 借（见 [GUI 应用里的模型 key](mcp.zh-CN.md#gui-应用里的模型-key)）。如果你的 key 设在登录 shell 读不到的地方，就写进服务的 `env` 配置。

**调用方读到的是自己的终端。** 给 `observe` 传 `app`。不传的话，axline 读的是最前面的应用。

**覆盖层碍事。** 在服务的环境变量里设 `AXLINE_OVERLAY=0`。

## 回复里的错误

| 回复 | 含义 | 怎么办 |
| --- | --- | --- |
| `unknown ref` | 这个元素已经不在屏幕上了 | 用最新回复里的 ref |
| `did not change` | 这个操作没有看得见的效果 | 换个元素，或者用菜单、快捷键。别重复同一个操作 |
| `accessibility info is sparse here` | 这个应用给辅助功能的信息很少（画布、游戏、部分 Electron 应用） | 先 `screenshot` 再 `click_at`，或者用 `click_visual` / `read_visual` |
| `… was launched but is not running` | 应用一启动就退出了，或者还在加载 | 再 `open_app` 一次，还不行就报告 |
| `no app named …` | macOS 按这个名字找不到应用 | 用应用在「应用程序」文件夹里的名字 |
| `not clicked: … is at its position` | 这个元素需要真实点击，但它被别的窗口、表单、弹出框或菜单挡住了，或者滚出了可见区域。什么也没发送 | 关掉或回应挡住它的东西，或者把元素滚动到可见处，再重新 observe |
| `press failed (accessibility error …), but it may still have reached the app` | 应用对按下操作回了一个错误，但这个错误说明不了它有没有执行，所以没有改用点击 | 先 observe 再决定要不要重试，免得按两次 |
| `refused: keyboard focus is in a password field` | 密码框有焦点时，发了不带 `ref` 的 `type`。什么也没输入 | 传密码框的 ref，或者先按一下你真正要输入的那个输入框 |
| `refused: … locks the screen`（或退出登录、打开“强制退出”窗口、清倒废纸篓） | 系统快捷键、带这种快捷键的菜单项，或苹果菜单里的睡眠、重新启动、关机、锁定屏幕、退出登录。什么也没发送 | 换个办法达到目的。确实需要的话，设置 `AXLINE_ALLOW_SYSTEM_KEYS=1`（[配置](configuration.zh-CN.md#安全)） |
| `refused: … is on the user's list of apps axline must not use` | 这个应用在 `AXLINE_DENY_APPS` 里。什么也没读取、没发送 | 如果要让 axline 用它，从列表里去掉 |
| `refused: … is a system process` / `… runs only in the background` | 从不操作 `loginwindow` 和 `WindowServer`；没有程序坞图标的应用不能被观察 | 换一个有程序坞图标的应用 |
| `unknown modifier "…"` | 组合键里有 `cmd`、`shift`、`option`（`alt`）、`ctrl` 以外的修饰键名。什么也没发送 | 只用这几个名字 |
| `… quit: it is no longer running` | 通过 MCP 使用时，正在操作的应用退出了（比如按了 `cmd+q`）；下面给的是现在最前面的应用 | observe 接下来要用的应用 |

## 已知限制

- **不暴露网页内容的 Electron 应用。** 在里面点网页内容，效果没有验证过。
- **Safari 阅读器模式**会让页面的一部分（比如维基百科的信息框）在 `find_text` 里搜不到。用 显示 > 隐藏阅读器（英文系统是 View > Hide Reader）关掉，再搜一次。
- **计算器**按运算优先级算，而且没有括号。要先按 `=` 拿到中间结果。
- **Intel 版**从 0.8.0 之后的版本开始提供。它是在 Apple 芯片上交叉编译的，只在 Rosetta 下检查过，没有在 Intel Mac 上跑过。

## 报告 bug

用 [bug 报告模板](https://github.com/kadaliao/axline/issues/new/choose) 开一个 issue，写上：

- `axline --version` 的输出（源码运行的话，在 `core/` 里跑 `bun src/cli.ts --version`，再加上 `git rev-parse --short HEAD`）和 macOS 版本；
- 怎么运行的：命令行，还是 MCP，以及哪个宿主应用；
- `axline doctor` 的输出（第一行就是同样的版本信息）；
- 目标或者工具调用，以及发生了什么。

屏幕文字、截图和动作缓存里有你屏幕上的内容。贴出来之前，先删掉不想公开的部分。
