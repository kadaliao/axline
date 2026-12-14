# MCP setup

**English** · [简体中文](mcp.zh-CN.md)

`axline mcp` runs an MCP server over stdio. The agent that calls it (Claude Code, Codex,
opencode, Cursor, Claude Desktop, DeepSeek Harness…) does the thinking; axline gives it a fast, exact
view of a Mac app and a way to act on it. The core tools need no model key.

- [Connect your agent](#connect-your-agent)
- [Permissions](#permissions)
- [Model keys under GUI apps](#model-keys-under-gui-apps)
- [Tools](#tools)
- [Tips for callers](#tips-for-callers)

## Connect your agent

```sh
axline setup                # the clients setup knows, whether each is installed and has axline
axline setup <client>       # claude-code, codex, opencode, cursor, claude-desktop or gemini
```

`axline setup <client>` registers the axline that runs it: for Homebrew the stable
`/opt/homebrew/opt/axline/bin/axline`, not the versioned Cellar path behind it; from a
checkout, `bun` and the checkout's `core/src/mcp.ts`. It shows what will change and asks
first; `--yes` skips the question.

| Client | What setup does |
| --- | --- |
| Claude Code | Runs `claude mcp add -s user axline -- <path> mcp`. `--scope local` or `--scope project` picks another scope. When axline is there with another path, it runs `claude mcp remove` first |
| Codex | Writes `[mcp_servers.axline]` in `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`) |
| opencode | Writes the global config, `~/.config/opencode/opencode.json` or `opencode.jsonc` (under `$XDG_CONFIG_HOME` if set), under `mcp.servers` or 1.x's `mcp`, whichever the file uses |
| Cursor | Writes `mcpServers.axline` in `~/.cursor/mcp.json` |
| Claude Desktop | Writes `mcpServers.axline` in `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Gemini CLI | Writes `mcpServers.axline` in `~/.gemini/settings.json` (or under `$GEMINI_CLI_HOME`) |

Only the axline entry's command and arguments change. Its `env` and everything else in
the file stay as they were, comments included, and the old file is kept next to it as
`<file>.axline-<time>.bak`. A file that doesn't parse is left alone. Setup prints the
names of environment variables, never their values. Run it again after moving axline
(from the installer to Homebrew, say); when nothing needs to change it writes nothing.
An entry under the old names `ocu` or `open-computer-use` that runs axline is renamed to
`axline`; one that runs another program is left alone, and setup says so. Then restart
the client, and grant it Accessibility as described under [permissions](#permissions).

### By hand

The examples use the release install path, `~/.local/share/axline/axline`. JSON and TOML
configs need the full path, so replace `/Users/you` with your home folder. To run a
source checkout instead, use `bun` as the command and `/path/to/axline/core/src/mcp.ts`
as the only argument. A config written for ocu (`~/.local/share/ocu/ocu`) keeps working;
see [moving from ocu](troubleshooting.md#moving-from-ocu-to-axline) to update it.

**Claude Code** (`-s user`: in every project, not just the current folder)

```sh
claude mcp add -s user axline -- ~/.local/share/axline/axline mcp
```

**Codex** (`~/.codex/config.toml`)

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

That adds the server to your global config, `~/.config/opencode/opencode.json` (or
`opencode.jsonc`, if that is the file you have), and prints the path. In 2.x, leaving out
`--global` adds it to the current project only; 1.x has no `--global` and always writes
the global config. By hand, in the same file:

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

The command and its arguments are one array, and settings go in `"environment"`, not
`"env"`. opencode 1.x has no `servers` level: put `"axline": {…}` straight under `"mcp"`.
2.x reads that form too. axline hasn't been tested under opencode's Code Mode, which is on
by default; add `"codemode": false` to the server if its tools misbehave. See opencode's
[MCP servers](https://opencode.ai/docs/mcp-servers/) page.

**Cursor, Claude Desktop, Gemini CLI and other JSON configs** (`~/.cursor/mcp.json`,
`~/Library/Application Support/Claude/claude_desktop_config.json`,
`~/.gemini/settings.json`, …)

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

**DeepSeek Harness.** Add this to `~/.dsh/cordis.patch.yml` under `insert:`, then
restart the app:

```yaml
- id: axline-mcp
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: axline
    transport: stdio
    command: /Users/you/.local/share/axline/axline
    args: [mcp]
```

To pass settings, add them to the server's environment in your host's config, for example
`"env": {"AXLINE_OVERLAY": "0"}` in JSON. [Configuration](configuration.md) lists them all.

## Permissions

macOS checks the app that starts the server, not axline itself:

- **Command-line agents** (Claude Code, Codex, opencode): grant Accessibility to your
  terminal app.
- **GUI apps** (Claude Desktop, Cursor, DeepSeek Harness, opencode's desktop app): grant
  Accessibility to that app, then quit and reopen it.

Accessibility is under System Settings > Privacy & Security > Accessibility. The
`screenshot`, `click_visual` and `read_visual` tools also need Screen Recording, in the
same place. `axline doctor`, run from the same app, tells you what is missing.

## Model keys under GUI apps

`observe`, `act` and `screenshot` need no keys. `click_visual` and `read_visual` need a
vision key, and `run_task` needs a planner key. Each of these appears only when its key
is set, so the caller never sees a tool that would just fail.

Apps started from the Dock don't get the variables your shell sets up. If neither
`DEEPSEEK_API_KEY` nor `AXLINE_API_KEY` is set when the server starts, it runs your login
shell once (`$SHELL -i -l -c env`) and borrows the variables whose names end in
`_API_KEY` or `_BASE_URL`, or start with `AXLINE_` (or the old `OCU_`), unless the server's
own config already sets them. They are kept in memory only and are not written anywhere. Set `AXLINE_SHELL_ENV=0` to turn this off and pass keys in the server's
`env` config instead.

## Tools

The server also sends usage instructions with the observe → act loop, when to batch and
what to do when stuck, so weaker models don't have to work this out themselves.

| Tool | Needs | What it does |
| --- | --- | --- |
| `observe {app?}` | – | Returns an app's window as text ([the screen](concepts.md#the-screen)). Pass `app`: the frontmost app is usually the caller's own terminal. The app is remembered for later calls |
| `act {action, …, then?}` | – | Runs one [action](concepts.md#actions), or a [batch](concepts.md#batches) through `then`, and returns the results and [what changed](concepts.md#change-replies) |
| `screenshot` | Screen Recording | An image of the observed window, plus the formula that turns an image pixel into a screen point for `act {action:"click_at"}`. For callers that can read images |
| `click_visual {target}` | vision key | Screenshots the window, has a vision model locate the described element, and clicks it. For callers that can't read images |
| `read_visual {question}` | vision key | Asks a vision model a question about the window |
| `run_task {goal}` | planner key | Hands the whole goal to the [built-in agent](agent.md), which uses its own planner and the action cache. Returns a summary; observe again afterwards |

`run_task` uses the same helper process as the other tools, so refs keep one numbering.

## Tips for callers

The server instructions cover the following. They are repeated here for people writing
prompts or their own clients.

- Start with `observe {app: "…"}` once. After that, every `act` reply shows the new
  screen, so a separate observe is rarely needed.
- Batch predictable steps (keypad presses, select all then Bold) with `then`.
- Use `set_value` for text fields, `menu{path}` or a shortcut for commands, and
  `find_text` to read long pages.
- For slow work (an export, a download, a page load), `act {action:"wait", text:"…"}`
  returns once the text shows, instead of observing again or sleeping.
- After `did not change`, try something else instead of repeating the action.
- After `unknown ref`, use a ref from the latest reply.
- If the element list is sparse (canvas, games), use `screenshot` then `click_at`, or
  `click_visual`.
- On an error about Accessibility permission or a locked screen, stop and tell the user.
  Retrying won't help.
- Finish by checking the result in the latest reply instead of assuming the action
  worked.

Measured: Claude Code (Sonnet) computed 789 × 36 on Calculator in 4 turns and 19 s,
using a batched `act`. Without batching the same task took 11 turns and 45 s.
