# MCP 接入

[English](mcp.md) · **简体中文**

`axline mcp` 通过 stdio 运行一个 MCP 服务。调用它的 agent（Claude Code、Codex、opencode、Cursor、
Claude Desktop、DeepSeek Harness……）负责思考；axline 给它一个快速、准确的 Mac 应用视图，以及操作应用的手段。
核心工具不需要模型 key。

- [接入你的 agent](#接入你的-agent)
- [权限](#权限)
- [GUI 应用里的模型 key](#gui-应用里的模型-key)
- [工具](#工具)
- [给调用方的建议](#给调用方的建议)

## 接入你的 agent

```sh
axline setup                # setup 认识的客户端，各自装了没有、接好 axline 没有
axline setup <客户端>       # claude-code、codex、opencode、cursor、claude-desktop 或 gemini
```

`axline setup <客户端>` 注册的是正在运行它的这个 axline：Homebrew 装的写稳定的
`/opt/homebrew/opt/axline/bin/axline`，不写它背后带版本号的 Cellar 路径；源码版写 `bun` 加上这份源码的
`core/src/mcp.ts`。它先列出要改什么，问过你再写；加 `--yes` 就不问。

| 客户端 | setup 做什么 |
| --- | --- |
| Claude Code | 运行 `claude mcp add -s user axline -- <路径> mcp`。`--scope local` 或 `--scope project` 换成别的作用域。已经有路径不同的 axline 时，先运行 `claude mcp remove` |
| Codex | 在 `~/.codex/config.toml`（或 `$CODEX_HOME/config.toml`）里写 `[mcp_servers.axline]` |
| opencode | 写全局配置 `~/.config/opencode/opencode.json` 或 `opencode.jsonc`（设了 `$XDG_CONFIG_HOME` 就在它下面），文件用的是 `mcp.servers` 还是 1.x 的 `mcp`，就写在哪里 |
| Cursor | 在 `~/.cursor/mcp.json` 里写 `mcpServers.axline` |
| Claude Desktop | 在 `~/Library/Application Support/Claude/claude_desktop_config.json` 里写 `mcpServers.axline` |
| Gemini CLI | 在 `~/.gemini/settings.json`（或 `$GEMINI_CLI_HOME` 下面）里写 `mcpServers.axline` |

只改 axline 这一项的命令和参数。它的 `env` 和文件里的其他内容原样保留，注释也在，旧文件另存在旁边，
名为 `<文件>.axline-<时间>.bak`。解析不了的文件不动。setup 只打印环境变量的名字，从不打印值。
axline 换了地方（比如从安装脚本换成 Homebrew）就再跑一次；没有要改的就什么都不写。
旧名字 `ocu` 或 `open-computer-use` 下指向 axline 的条目会改名为 `axline`；指向别的程序的不动，setup 会说出来。
然后重启客户端，再按[权限](#权限)一节给它开辅助功能。

### 手动配置

下面的例子用的是发布版的安装路径 `~/.local/share/axline/axline`。JSON 和 TOML 配置里要写完整路径，
所以把 `/Users/you` 换成你的主目录。如果要跑源码版，命令改成 `bun`，唯一的参数是
`/path/to/axline/core/src/mcp.ts`。为 ocu 写的配置（`~/.local/share/ocu/ocu`）照常能用，想改过来见[从 ocu 迁移](troubleshooting.zh-CN.md#从-ocu-迁移到-axline)。

**Claude Code**（`-s user`：所有项目都能用，不只是当前目录）

```sh
claude mcp add -s user axline -- ~/.local/share/axline/axline mcp
```

**Codex**（`~/.codex/config.toml`）

```toml
[mcp_servers.axline]
command = "/Users/you/.local/share/axline/axline"
args = ["mcp"]
```

**opencode**

```sh
opencode mcp add axline --global -- ~/.local/share/axline/axline mcp   # 2.x
opencode mcp add axline -- ~/.local/share/axline/axline mcp            # 1.x
opencode mcp list
```

这会把服务加到全局配置 `~/.config/opencode/opencode.json`（如果你用的是 `opencode.jsonc`，就加到那个文件），并打印出文件路径。2.x 去掉 `--global` 就只加到当前项目；1.x 没有 `--global`，总是写全局配置。手动配置的话，写在同一个文件里：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "axline": {
        "type": "local",
        "command": ["/Users/you/.local/share/axline/axline", "mcp"]
      }
    }
  }
}
```

命令和参数写在同一个数组里，设置放在 `"environment"` 里，不是 `"env"`。opencode 1.x 没有 `servers` 这一层：把 `"axline": {…}` 直接放在 `"mcp"` 下面，2.x 也认这种写法。axline 还没在 opencode 默认开启的 Code Mode 下测过；如果工具表现不对，给这个服务加上 `"codemode": false`。详见 opencode 的 [MCP servers](https://opencode.ai/docs/mcp-servers/) 文档。

**Cursor、Claude Desktop、Gemini CLI 以及其他 JSON 配置**（`~/.cursor/mcp.json`、`~/.gemini/settings.json`、
`~/Library/Application Support/Claude/claude_desktop_config.json`……）

```json
{
  "mcpServers": {
    "axline": {
      "command": "/Users/you/.local/share/axline/axline",
      "args": ["mcp"]
    }
  }
}
```

**DeepSeek Harness。** 把下面这段加到 `~/.dsh/cordis.patch.yml` 的 `insert:` 下面，然后重启应用：

```yaml
- id: axline-mcp
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: axline
    transport: stdio
    command: /Users/you/.local/share/axline/axline
    args: [mcp]
```

要传设置的话，把它们加到宿主配置里这个服务的环境变量中，比如 JSON 里写
`"env": {"AXLINE_OVERLAY": "0"}`。全部设置见[配置](configuration.zh-CN.md)。

## 权限

macOS 检查的是启动这个服务的应用，而不是 axline 本身：

- **命令行 agent**（Claude Code、Codex、opencode）：给你的终端应用开辅助功能权限。
- **GUI 应用**（Claude Desktop、Cursor、DeepSeek Harness、opencode 桌面版）：给这个应用开辅助功能权限，然后退出并重新打开它。

辅助功能在 系统设置 > 隐私与安全性 > 辅助功能。`screenshot`、`click_visual` 和 `read_visual`
还需要屏幕录制权限，在同一个地方。在同一个应用里运行 `axline doctor`，它会告诉你缺什么。

## GUI 应用里的模型 key

`observe`、`act` 和 `screenshot` 不需要 key。`click_visual` 和 `read_visual` 需要视觉模型的 key，
`run_task` 需要规划模型（planner）的 key。这几个工具只在对应的 key 设置好时才出现，
所以调用方不会看到一个注定失败的工具。

从程序坞启动的应用拿不到你的 shell 里设置的变量。服务启动时，如果 `DEEPSEEK_API_KEY` 和
`AXLINE_API_KEY` 都没设置，它会运行一次你的登录 shell（`$SHELL -i -l -c env`），
借用名字以 `_API_KEY` 或 `_BASE_URL` 结尾、或者以 `AXLINE_`（或旧的 `OCU_`）开头的变量，服务自己的配置里已经设了的除外。这些变量只保存在内存里，
不会写到任何地方。设置 `AXLINE_SHELL_ENV=0` 可以关掉这个行为，改在服务的 `env` 配置里传 key。

## 工具

服务还会发一份使用说明，讲 observe → act 的循环、什么时候该批量、卡住了怎么办，
这样能力弱一些的模型不用自己摸索。

| 工具 | 需要 | 作用 |
| --- | --- | --- |
| `observe {app?}` | – | 以文字返回一个应用的窗口（见[屏幕](concepts.zh-CN.md#屏幕)）。要传 `app`：最前面的应用通常是调用方自己的终端。这个应用会被记住，供之后的调用使用 |
| `act {action, …, then?}` | – | 执行一个[操作](concepts.zh-CN.md#操作)，或通过 `then` 执行一组[批量操作](concepts.zh-CN.md#批量操作)，返回结果和[变了什么](concepts.zh-CN.md#变化回复) |
| `screenshot` | 屏幕录制 | 被观察窗口的图片，外加一个公式，把图片像素换算成屏幕坐标点，供 `act {action:"click_at"}` 使用。给能看图的调用方用 |
| `click_visual {target}` | 视觉模型 key | 给窗口截图，让视觉模型找到描述的元素并点击它。给不能看图的调用方用 |
| `read_visual {question}` | 视觉模型 key | 就这个窗口向视觉模型提一个问题 |
| `run_task {goal}` | 规划模型 key | 把整个目标交给[内置 agent](agent.zh-CN.md)，它用自己的规划模型和动作缓存。返回一段总结；之后要重新 observe |

`run_task` 和其他工具共用同一个 helper 进程，所以 ref 的编号是统一的。

## 给调用方的建议

下面这些服务的使用说明里都有，这里再列一遍，方便写提示词或自己写客户端的人参考。

- 先调用一次 `observe {app: "…"}`。之后每次 `act` 的回复都会给出新屏幕，很少需要再单独 observe。
- 可预料的步骤（按计算器的数字键、全选再加粗）用 `then` 批量执行。
- 输入框用 `set_value`，命令用 `menu{path}` 或快捷键，长页面用 `find_text` 来读。
- 慢的操作（导出、下载、网页加载）用 `act {action:"wait", text:"…"}`，文字一出现就返回，不用一遍遍 observe 或 sleep。
- 收到 `did not change` 后换个办法，不要重复同一个操作。
- 收到 `unknown ref` 后，用最新回复里的 ref。
- 元素列表很稀疏时（画布、游戏），先 `screenshot` 再 `click_at`，或者用 `click_visual`。
- 遇到辅助功能权限或屏幕锁定的报错，停下来告诉用户。重试没用。
- 最后在最新回复里确认结果，不要想当然地认为操作成功了。

实测：Claude Code（Sonnet）在计算器里算 789 × 36，用一次批量 `act`，4 轮、19 秒完成。
不用批量，同样的任务要 11 轮、45 秒。
