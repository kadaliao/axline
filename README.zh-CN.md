<h1 align="center">axline</h1>

<p align="center">
  快速、以辅助功能为先的 macOS computer use。<br>
  让任何 AI agent 以文字的形式看到并操作 Mac 应用，截图只作兜底。
</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <a href="https://github.com/kadaliao/axline/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/kadaliao/axline"></a>
  <img alt="macOS 13 或更高" src="https://img.shields.io/badge/macOS-13%2B-blue">
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/github/license/kadaliao/axline"></a>
</p>

---

axline 读取 Mac 应用的辅助功能树（accessibility tree），把它变成几行简短的文字交给模型。
每个元素一行，每行带一个 ref，模型拿 ref 就能操作这个元素：

    app: 文本编辑 | window: 未命名
    e112 CheckBox "粗体" [checked]
    e107 PopUpButton "字样" = "Helvetica"
    e131 TextArea "hello"

模型直接按 `e112`，不用去猜像素坐标；每次回复都会告诉它屏幕上变了什么。有两种用法：

- **作为 MCP 服务**，接到你正在用的 agent 上（Claude Code、Codex、opencode、Cursor、
  Claude Desktop、DeepSeek Harness……）。思考由你的 agent 来做，axline 自己不需要模型 key。
- **作为独立 agent**：`axline run "<目标>"` 用任意兼容 OpenAI 接口的模型来规划（默认 DeepSeek）。

## 让你的 agent 更快、更省

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/vs-agent-desktop-zh-dark.svg">
    <img alt="axline（当时叫 ocu，0.7.0）对比 agent-desktop 1.3.1，同样四个任务：84 秒对 173 秒，29 次工具调用对 73 次，27 万输入 token 对 214.5 万，$0.24 对 $0.95" src="docs/assets/vs-agent-desktop-zh-light.svg" width="820">
  </picture>
</p>

同一个模型做同样的四个任务，用 axline 的 agent 只花了用
[agent-desktop](https://github.com/vercel-labs/agent-desktop) 的一半时间，工具调用是它的四成，
输入 token 是八分之一，费用是四分之一。两边每次都做对了。
每个任务的数字、测试设置和这次测试的局限见[基准测试](docs/benchmarks.zh-CN.md)。

## 亮点

- **用文字，不用像素。** 元素带着自己的状态（`[checked]`、`[selected]`、`= "value"`）。
  对纯文本模型来说很省，操作也能准确落到元素上。
- **回复会说明变了什么。** 每次操作后，回复要么是 `did not change`，要么只列出变化的那几行，
  要么在弹出新窗口或对话框时给出整屏。调用方不需要再单独看一次。
- **批量操作。** 一次调用里可以放好几步；在会改变屏幕的步骤之间，axline 会等屏幕稳定。
  Claude Code 在计算器里算 789 × 36，用批量 4 轮、19 秒；不用批量要 11 轮、45 秒。
- **快。** helper 里一次按下只要几毫秒，读一个窗口几十毫秒，时间花在模型上，不花在工具上。
- **截图兜底。** 对画布类应用、游戏和部分 Electron 应用，视觉模型可以定位并点击辅助功能树里没有的东西。
  这一项是可选的。
- **动作缓存。** 内置 agent 会保存成功过的任务，下次换了数字或引号里的文字也能直接重放，不调用模型。
- **小。** 一个 Swift helper 加一个 TypeScript core，发布成单个可执行文件。

## 系统要求

- macOS 13 或更高，Apple 芯片和 Intel 都可以。Intel 版从 0.8.0 之后的版本开始提供；
  要在 Intel Mac 上用 0.8.0，请[从源码构建](#从源码构建)。日常测试在 macOS 26 上进行。
- 运行 axline 的那个应用需要**辅助功能**权限：你的终端，或者承载 MCP 服务的 GUI 应用。
- 只有截图和视觉兜底需要**屏幕录制**权限。
- 只有 `axline run` 和可选的视觉工具需要模型 key，见[配置](docs/configuration.zh-CN.md)。

## 安装

用 Homebrew：

```sh
brew install kadaliao/tap/axline
```

Homebrew 装的那份在 `/opt/homebrew/opt/axline/bin/axline`（Intel Mac 上是 `/usr/local/opt/...`）。
或者用发布包，Apple 芯片用 `macos-arm64`，Intel 用 `macos-x86_64`：

```sh
arch=$(uname -m)   # arm64 或 x86_64
gh release download -R kadaliao/axline -p "*-macos-$arch.tar.gz" -p checksums.txt
shasum -a 256 -c checksums.txt --ignore-missing
tar xzf axline-*-macos-$arch.tar.gz
sh axline-*-macos-$arch/install.sh
```

没有装 GitHub CLI 的话，从[最新版本](https://github.com/kadaliao/axline/releases/latest)页面下载压缩包。
0.8.0 及以前的版本没有 `checksums.txt`（跳过 `shasum` 那一行），也没有 Intel 版。
安装脚本会把 `axline` 和它的 helper 放进 `~/.local/share/axline`（可以用 `AXLINE_HOME` 改），
并创建链接 `~/.local/bin/axline`。确认 `~/.local/bin` 在你的 `PATH` 里。

> axline 原名 open-computer-use（命令 `ocu`）。旧的命令、路径和 `OCU_*` 变量都还能用，
> 见[从 ocu 迁移](docs/troubleshooting.zh-CN.md#从-ocu-迁移到-axline)。

## 快速上手

**接入你的 agent。** `axline setup` 列出它认识的 agent，以及每个是否已经接好 axline；
`axline setup <客户端>` 把这份安装的 MCP 服务注册到其中一个：

```sh
axline setup               # claude-code、codex、opencode、cursor、claude-desktop、gemini
axline setup claude-code   # 或者 codex、opencode……
```

它写进去的是正在运行的这个 axline 的路径，会先列出要改什么，问过你再写。
其他客户端，以及手写配置的方法，见 [MCP 接入](docs/mcp.zh-CN.md)。

先检查权限和 key，再看一个应用：

```sh
axline doctor              # 检查权限，以及哪些模型 key 能用
axline observe Calculator  # 列出计算器的元素，每行一个
```

然后对 agent 说类似这样的话：*"用 axline 在计算器里算 789 × 36。"*
能加载 skill 的 agent 还可以装上 axline 的 skill，它从已安装的版本里学这套用法：
`npx skills add kadaliao/axline --skill axline`。

**或者让 axline 自己干：**

```sh
export DEEPSEEK_API_KEY=...
axline run "新建一条备忘录写 hello"
```

## 工作原理

```mermaid
flowchart LR
  agent["你的 agent<br/>（Claude Code、Codex、Cursor……）"] -- "MCP，走 stdio" --> core
  run["axline run #quot;目标#quot;"] --> core
  core["core（TypeScript）<br/>observe / act、等屏幕稳定、变化列表、<br/>内置 agent、动作缓存"] -- "JSON 行，走 stdio" --> helper["axline-mac（Swift）"]
  helper -- "辅助功能 API、输入事件" --> apps["Mac 应用"]
  core -. "可选" .-> models[("规划模型、Jev、<br/>视觉模型")]
```

`axline-mac` 负责读取辅助功能树、发送输入，并画一层覆盖层，显示它在哪里操作。
core 把读到的内容转成文字，每次操作后等屏幕稳定，算出变了什么，并运行内置 agent。
细节见[架构](docs/architecture.zh-CN.md)。

| 命令 | 作用 |
| --- | --- |
| `axline doctor` | 先打印版本那一行，再检查权限，以及规划模型、Jev 和视觉模型的 key 哪些能用 |
| `axline observe [app]` | 打印一个应用的元素（不指定时读最前面的应用） |
| `axline mcp` | 通过 stdio 运行 MCP 服务 |
| `axline setup [客户端]` | 把 MCP 服务注册到某个 agent 的配置里，不带参数时列出各个 agent |
| `axline guide` | 打印给 agent 看的使用指南：MCP 服务的说明，再加上接入和排错 |
| `axline run "<goal>" [--no-cache]` | 让内置 agent 完成一个目标 |
| `axline cache [clear]` | 列出或清空动作缓存 |
| `axline --version` | 打印版本号、架构和 helper 路径（也可以写 `axline version`） |

## 安全与隐私

axline 用你的权限操作你真实的桌面。光标覆盖层会显示它在哪里操作；屏幕锁定时，所有操作都会被拒绝。

- **哪些内容会离开你的 Mac。** `axline run` 时，屏幕文字会发给你配置的模型：规划模型，
  以及设置了的话 Jev 或快速模型。截图只在用到截图兜底时才发给视觉模型。
  用 MCP 时，你的 agent 看到的内容发往哪里，由你的 agent 决定。
- **屏幕上的文字可能误导模型。** 网页或消息里可能藏着指令。只把你愿意在旁边看着的任务交给 axline，
  并且只在你信任的应用里用。
- **留在本地的东西也可能是隐私。** `observe` 的输出、截图、基准测试结果和动作缓存
  （`~/.cache/axline/actions.json`）里都有你屏幕上的内容。贴进 issue 之前先检查一遍。
- **从不读取密码框。** 密码框列为 `SecureTextField`，不带内容，也不带长度；只有调用方用 ref 指名时才会往里输入。
  内置 agent 往密码框里输入的内容，在它的日志里会被抹掉，也从不进动作缓存。
- **有些操作会被拒绝。** 锁屏、退出登录、打开“强制退出”、清倒废纸篓、睡眠、重新启动和关机的快捷键和菜单项都会被拒绝，
  除非你设置了 `AXLINE_ALLOW_SYSTEM_KEYS=1`。`cmd+q` 允许。见[拒绝的操作](docs/concepts.zh-CN.md#拒绝的操作)。
- **别让它碰敏感应用。** 把 axline 绝不能读取、绝不能操作的应用（比如密码管理器和银行应用）写进 `AXLINE_DENY_APPS`：

  ```sh
  export AXLINE_DENY_APPS="1Password,Keychain Access,com.apple.Passwords"
  ```

## 文档

| | |
| --- | --- |
| [概念](docs/concepts.zh-CN.md) | 屏幕格式、ref、操作、变化回复、批量操作 |
| [MCP 接入](docs/mcp.zh-CN.md) | 接入 Claude Code、Codex、opencode、Cursor、Claude Desktop 和 DeepSeek Harness，以及工具参考 |
| [内置 agent](docs/agent.zh-CN.md) | `axline run`：模型、批量、本地完成检查、动作缓存 |
| [配置](docs/configuration.zh-CN.md) | 所有环境变量，以及规划和视觉模型的选择 |
| [故障排查](docs/troubleshooting.zh-CN.md) | 权限、常见错误、已知限制 |
| [架构](docs/architecture.zh-CN.md) | helper 和 core 怎么配合，以及 helper 协议 |
| [基准测试](docs/benchmarks.zh-CN.md) | 和 agent-desktop 的对比，以及怎么跑基准测试 |
| [路线图](docs/roadmap.zh-CN.md) | axline 接下来往哪走，以及每项工作的计划 |
| [参与贡献](CONTRIBUTING.zh-CN.md) | 开发环境、测试、约定 |
| [更新日志](CHANGELOG.zh-CN.md) | 每个版本改了什么 |
| [安全](SECURITY.md) | 报告漏洞 |

## 从源码构建

需要 Xcode 命令行工具（Swift 5.9 或更高）和 [Bun](https://bun.sh)。

```sh
git clone https://github.com/kadaliao/axline.git
cd axline
(cd mac && swift build -c release)
(cd core && bun install)
bun core/src/cli.ts doctor
```

在源码目录里，`bun core/src/cli.ts` 接受和 `axline` 一样的命令。把这份源码注册成 MCP 服务：
`bun core/src/cli.ts setup <客户端>`。
`./scripts/release.sh` 用来构建两种芯片的发布包，见[发布流程](docs/releasing.zh-CN.md)。

## 参与贡献

欢迎提 bug、补充基准任务、修某个具体应用的问题，也欢迎改进翻译。
动手之前请先读 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 许可证

MIT，见 [LICENSE](LICENSE)。
