<h1 align="center">axline</h1>

<p align="center">
  Fast, accessibility-first computer use for macOS.<br>
  Lets any AI agent see and operate Mac apps as text, with screenshots only as a fallback.
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/kadaliao/axline/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/kadaliao/axline"></a>
  <img alt="macOS 13 or later" src="https://img.shields.io/badge/macOS-13%2B-blue">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/kadaliao/axline"></a>
</p>

---

axline reads a Mac app's accessibility tree and shows it to a model as short lines of
text, one per element, each with a ref the model can act on:

    app: TextEdit | window: Untitled
    e112 CheckBox "Bold" [checked]
    e107 PopUpButton "Typeface" = "Helvetica"
    e131 TextArea "hello"

The model presses `e112` instead of guessing pixel coordinates, and each reply tells
it what changed. You can use it in two ways:

- **As an MCP server** for the agent you already use (Claude Code, Codex, opencode,
  Cursor, Claude Desktop, DeepSeek Harness…). Your agent does the thinking; axline needs no model
  key of its own.
- **As a standalone agent**: `axline run "<goal>"` plans with any OpenAI-compatible model
  (DeepSeek by default).

## Faster and cheaper for your agent

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/vs-agent-desktop-en-dark.svg">
    <img alt="axline (as ocu 0.7.0) against agent-desktop 1.3.1 over the same four tasks: 84 s against 173 s, 29 tool calls against 73, 270k input tokens against 2,145k, $0.24 against $0.95" src="docs/assets/vs-agent-desktop-en-light.svg" width="820">
  </picture>
</p>

With the same model on the same four tasks, an agent using axline finished in half the time
of one using [agent-desktop](https://github.com/vercel-labs/agent-desktop), with 2.5×
fewer tool calls, 8× fewer input tokens and a quarter of the cost. Both passed every run.
The per-task numbers, the setup and the limits of the test are in
[benchmarks](docs/benchmarks.md).

## Highlights

- **Text, not pixels.** Elements come with their state (`[checked]`, `[selected]`,
  `= "value"`). That is cheap for text-only models, and actions land on exact elements.
- **Replies say what changed.** After an action the reply is `did not change`, only the
  lines that changed, or the full screen when a window or dialog opens. The caller
  doesn't need a separate look.
- **Batches.** Several steps go in one call; between steps that change the screen, axline
  waits for it to settle. Claude Code computed 789 × 36 on Calculator in 4 turns and 19 s
  with batching, 11 turns and 45 s without.
- **Fast.** A press takes a few milliseconds in the helper and reading a window tens of
  milliseconds, so the time goes to the model, not to the tool.
- **Screenshot fallback.** For canvas apps, games and some Electron apps, a vision model
  can locate and click what the accessibility tree doesn't list. This is optional.
- **Action cache.** The built-in agent saves tasks that worked and replays them, with new
  numbers or quoted text, without calling a model.
- **Small.** A Swift helper and a TypeScript core, shipped as a single binary.

## Requirements

- macOS 13 or later, on Apple silicon or Intel. Intel builds start with the release after
  0.8.0; for 0.8.0 on an Intel Mac, [build from source](#build-from-source). Day-to-day
  testing is on macOS 26.
- **Accessibility** permission for the app that runs axline: your terminal, or the GUI app
  that hosts the MCP server.
- **Screen Recording** permission only for screenshots and the vision fallback.
- A model key only for `axline run` and the optional vision tools. See
  [configuration](docs/configuration.md).

## Install

With Homebrew:

```sh
brew install kadaliao/tap/axline
```

Homebrew's copy lives at `/opt/homebrew/opt/axline/bin/axline` (`/usr/local/opt/...` on an
Intel Mac). Or from the release archive, `macos-arm64` for
Apple silicon and `macos-x86_64` for Intel:

```sh
arch=$(uname -m)   # arm64 or x86_64
gh release download -R kadaliao/axline -p "*-macos-$arch.tar.gz" -p checksums.txt
shasum -a 256 -c checksums.txt --ignore-missing
tar xzf axline-*-macos-$arch.tar.gz
sh axline-*-macos-$arch/install.sh
```

Without the GitHub CLI, download the archive from the
[latest release](https://github.com/kadaliao/axline/releases/latest) instead. Releases up
to 0.8.0 have no `checksums.txt` (skip the `shasum` line) and no Intel archive.
The installer puts `axline` and its helper in `~/.local/share/axline` (override with
`AXLINE_HOME`) and links `~/.local/bin/axline`. Make sure `~/.local/bin` is on your `PATH`.

> axline was formerly open-computer-use (`ocu`). Old commands, paths and `OCU_*` variables
> still work; see [moving from ocu](docs/troubleshooting.md#moving-from-ocu-to-axline).

## Quick start

**Connect your agent.** `axline setup` lists the agents it knows and whether each already
has axline; `axline setup <client>` registers this install's MCP server in one:

```sh
axline setup               # claude-code, codex, opencode, cursor, claude-desktop, gemini
axline setup claude-code   # or codex, opencode, ...
```

It writes the path of the axline that runs it, shows what will change and asks first.
Other clients, and the configs by hand, are in [MCP setup](docs/mcp.md).

Check permissions and keys, then look at an app:

```sh
axline doctor              # permissions, and which model keys answer
axline observe Calculator  # Calculator's elements, one per line
```

Then ask your agent something like *"Use axline to work out 789 × 36 in Calculator."*
Agents that load skills can also install the axline skill, which teaches them the loop
from the installed version: `npx skills add kadaliao/axline --skill axline`.

**Or let axline do it alone:**

```sh
export DEEPSEEK_API_KEY=...
axline run "Create a new note in Notes that says hello"
```

## How it works

```mermaid
flowchart LR
  agent["Your agent<br/>(Claude Code, Codex, Cursor…)"] -- "MCP over stdio" --> core
  run["axline run #quot;goal#quot;"] --> core
  core["core (TypeScript)<br/>observe / act, settle, change lists,<br/>built-in agent, action cache"] -- "JSON lines over stdio" --> helper["axline-mac (Swift)"]
  helper -- "Accessibility API, input events" --> apps["Mac apps"]
  core -. "optional" .-> models[("planner, Jev,<br/>vision models")]
```

`axline-mac` reads the accessibility tree, sends input and draws an overlay that shows where
it acts. The core turns what it reads into text, waits for the screen to settle after
each action, works out what changed, and runs the built-in agent.
[Architecture](docs/architecture.md) has the details.

| Command | What it does |
| --- | --- |
| `axline doctor` | Prints the version line, then checks permissions and which planner, Jev and vision keys answer |
| `axline observe [app]` | Prints an app's elements (the frontmost app if none is named) |
| `axline mcp` | Runs the MCP server over stdio |
| `axline setup [client]` | Registers the MCP server in an agent's config, or lists the agents |
| `axline guide` | Prints the guide for agents: the MCP server's instructions, then setup and troubleshooting |
| `axline run "<goal>" [--no-cache]` | Runs the built-in agent on a goal |
| `axline cache [clear]` | Lists or clears the action cache |
| `axline --version` | Prints the version, the architecture and the helper path (also `axline version`) |

## Safety and privacy

axline operates your real desktop with your permissions. A cursor overlay shows where it
acts, and every action is refused while the screen is locked.

- **What leaves your Mac.** In `axline run`, the screen text goes to the models you
  configured: the planner, and Jev or a fast model if you set one. Screenshots go to the
  vision model, only when the screenshot fallback is used. Under MCP, what your agent
  sees goes wherever your agent sends it.
- **Text on screen can mislead a model.** A web page or a message can contain
  instructions. Give axline tasks you would be willing to watch, in apps you trust.
- **What stays local can still be private.** `observe` output, screenshots, benchmark
  results and the action cache (`~/.cache/axline/actions.json`) contain what was on your
  screen. Check them before you paste them into an issue.
- **Password fields are never read.** They are listed as `SecureTextField`, without
  their text or its length, and text goes into one only when the caller names it by its
  ref. What the built-in agent types into one is blanked in its logs and never cached.
- **Some things are refused.** The shortcuts and menu items that lock the screen, log
  out, open Force Quit, empty the Trash, sleep, restart or shut down are refused unless
  you set `AXLINE_ALLOW_SYSTEM_KEYS=1`. `cmd+q` is allowed. See
  [refusals](docs/concepts.md#refusals).
- **Keep it out of sensitive apps.** List the apps axline must never read or use, such as
  your password manager and banking apps, in `AXLINE_DENY_APPS`:

  ```sh
  export AXLINE_DENY_APPS="1Password,Keychain Access,com.apple.Passwords"
  ```

## Documentation

| | |
| --- | --- |
| [Concepts](docs/concepts.md) | The screen format, refs, actions, change replies, batches |
| [MCP setup](docs/mcp.md) | Connecting Claude Code, Codex, opencode, Cursor, Claude Desktop and DeepSeek Harness, plus the tool reference |
| [Built-in agent](docs/agent.md) | `axline run`: models, batching, the local finish check, the action cache |
| [Configuration](docs/configuration.md) | Every environment variable, and model choices for planning and vision |
| [Troubleshooting](docs/troubleshooting.md) | Permissions, common errors, known limits |
| [Architecture](docs/architecture.md) | How the helper and the core fit together, and the helper protocol |
| [Benchmarks](docs/benchmarks.md) | The comparison with agent-desktop, and how to run the benchmarks |
| [Roadmap](docs/roadmap.md) | Where axline is going, and a plan for each piece of work |
| [Contributing](CONTRIBUTING.md) | Development setup, tests, conventions |
| [Changelog](CHANGELOG.md) | What changed in each version |
| [Security](SECURITY.md) | Reporting a vulnerability |

## Build from source

You need the Xcode command line tools (Swift 5.9 or later) and [Bun](https://bun.sh).

```sh
git clone https://github.com/kadaliao/axline.git
cd axline
(cd mac && swift build -c release)
(cd core && bun install)
bun core/src/cli.ts doctor
```

From a checkout, `bun core/src/cli.ts` takes the same commands as `axline`. To register this
copy as an MCP server: `bun core/src/cli.ts setup <client>`.
`./scripts/release.sh` builds the release archives for both architectures; see
[releasing](docs/releasing.md).

## Contributing

Bug reports, benchmark tasks, fixes for specific apps and translations are welcome.
Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security problems privately
as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
