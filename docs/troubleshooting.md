# Troubleshooting

**English** · [简体中文](troubleshooting.zh-CN.md)

Start with `axline doctor`, run from the same app that runs axline. It says which binary
runs, then checks Accessibility, Screen Recording, and which planner, Jev and vision keys
answer.

- [Permissions](#permissions)
- [Installing and starting](#installing-and-starting)
- [Moving from ocu to axline](#moving-from-ocu-to-axline)
- [MCP](#mcp)
- [Errors in replies](#errors-in-replies)
- [Known limits](#known-limits)
- [Reporting a bug](#reporting-a-bug)

## Permissions

**"Accessibility: not granted".** Grant Accessibility to the app that starts axline, in
System Settings > Privacy & Security > Accessibility, then quit and reopen that app.
For the command line that is your terminal. Under MCP it is the host: Claude Desktop,
Cursor, DeepSeek Harness, or the terminal running Claude Code, Codex or opencode.

**Granted, but reading an app fails.** `doctor` prints the error. A locked screen,
or an app that is still launching, are the usual causes.

**"Screen Recording" fails.** Only `screenshot`, `click_visual` and `read_visual` need
it. Grant it in the same settings page and reopen the app.

## Installing and starting

**`axline: command not found`.** The installer links `~/.local/bin/axline`. Add `~/.local/bin`
to your `PATH`, or run `~/.local/share/axline/axline`.

**axline is killed right after it starts (exit 137).** macOS kills a signed binary that was
overwritten in place. Install with `install.sh`, which removes the old files first and
signs the new ones, instead of copying over them.

**"bad CPU type in executable".** The archive is for the other kind of Mac. Take the one
named for `uname -m`: `macos-arm64` on Apple silicon, `macos-x86_64` on Intel. (On Apple
silicon the x86_64 build does run under Rosetta, but its first start takes about 20 seconds
while Rosetta translates it.)

**0.8.0 doesn't start on macOS 13 to 15 (Apple silicon).** Its `axline` was built for macOS
26 by mistake; `vtool -show-build "$(which axline)"` shows `minos 26.0`. Later releases are
built for macOS 13; until the next one is out, [build from source](../README.md#build-from-source).

**"helper not built"** (source checkout). Run `swift build -c release` in `mac/`.

**"axline-mac did not answer … within 20s".** The app being read is not responding. Try
again once it responds, or raise `AXLINE_CALL_TIMEOUT_MS`.

## Moving from ocu to axline

Up to 0.7.1 axline was called open-computer-use, with the command `ocu`. It was renamed
because another project, iFurySt/open-computer-use, also installs an `ocu` command and
reports the same MCP server name. Setups made for `ocu` keep working; this is what
changed and how to move over when you want to.

| Before | Now |
| --- | --- |
| `ocu` | `axline` |
| `ocu-mac` | `axline-mac` |
| `~/.local/share/ocu`, `~/.local/bin/ocu` | `~/.local/share/axline`, `~/.local/bin/axline` |
| `brew install kadaliao/tap/ocu`, `/opt/homebrew/opt/ocu/bin/ocu` | `brew install kadaliao/tap/axline`, `/opt/homebrew/opt/axline/bin/axline` |
| `OCU_*` variables (`OCU_API_KEY`, `OCU_OVERLAY`…) | `AXLINE_*` (`AXLINE_API_KEY`, `AXLINE_OVERLAY`…) |
| `~/.cache/ocu/actions.json` | `~/.cache/axline/actions.json` |
| MCP server name `open-computer-use` | `axline` |

MCP tool names (`observe`, `act`…) and the screen format are the same.

**What keeps working.**

- **Variables.** Every `OCU_*` variable is still read when its `AXLINE_*` name isn't
  set. When both are set, the `AXLINE_` one wins. Key names that belong to providers
  (`DEEPSEEK_API_KEY`, `STEPFUN_API_KEY`…) are unchanged.
- **The action cache.** The first time axline uses the cache, it moves `~/.cache/ocu`
  to `~/.cache/axline` if the new folder doesn't exist yet. If the new folder already
  exists, the old one is left as it is.
- **The install folder.** `install.sh` installs into `~/.local/share/axline`. When it
  finds an earlier install (`~/.local/share/ocu`, or `OCU_HOME` if set), it replaces the
  `ocu` and `ocu-mac` files it put there with links to `axline` and `axline-mac`, so a
  config that names `~/.local/share/ocu/ocu` runs the new version. Nothing else in that
  folder is touched, and the folder isn't removed; delete it yourself once nothing
  refers to it.
- **The `ocu` command.** If `~/.local/bin/ocu` was a link to an earlier install, or is
  missing next to one, the installer points it at `axline`. If it belongs to another
  program, it is left alone and the installer says so. A fresh install creates no `ocu`.
  Run as `ocu`, axline behaves the same and, when stderr is a terminal, prints a
  one-line notice there. It prints nothing extra in `mcp` mode, and never on stdout.

**Moving over.**

1. In scripts, call `axline` instead of `ocu`.
2. Rename `OCU_*` variables to `AXLINE_*` in your shell profile and in MCP configs'
   `env` blocks.
3. Re-register the MCP server with the new path and name, for example in Claude Code:

   ```sh
   claude mcp remove ocu
   claude mcp add axline -- ~/.local/share/axline/axline mcp
   ```

   In JSON or TOML configs, change the `command` to the new path and the server's key
   (`"ocu"`, `[mcp_servers.ocu]`) to `axline`; `axline setup <client>` does that for the
   clients it knows, keeping the entry's `env`. [MCP setup](mcp.md#connect-your-agent)
   has each client's format. Hosts name the tools after that key (Claude Code's
   `mcp__ocu__act` becomes `mcp__axline__act`), so update permission lists that name
   them.
4. Homebrew: `brew install kadaliao/tap/axline`, then use
   `/opt/homebrew/opt/axline/bin/axline` as the MCP command.
5. Once nothing refers to them, remove `~/.local/share/ocu`, `~/.local/bin/ocu` and
   `~/.cache/ocu`.

If an `ocu` on your `PATH` isn't axline (`ocu --version` doesn't start with `axline`),
configs that still call `ocu` reach the other program: move them over as above.
`axline doctor` and `axline setup` warn about such an `ocu`, and setup lists the entries
that run it; it leaves them alone, since they may be meant for that program.

## MCP

**The agent has no axline tools.** The server isn't registered in that client, or the
client hasn't restarted since. `axline setup` lists the clients and whether each has
axline; `axline setup <client>` adds it. Then start a new session (command-line agents)
or quit and reopen the app (Claude Desktop, Cursor).

**A config runs another axline.** `axline setup` shows `axline runs <path>` for a client
whose entry names another binary, such as an old install after moving to Homebrew. Run
`axline setup <client>` from the axline you want; the first lines it prints (also in
`axline doctor`) say which binary that is.

**setup says a config "does not parse".** It never rewrites a file it can't read
completely. Fix the line it names, or move the file away so setup starts a new one, and
run it again. For an entry in a form it doesn't edit (a TOML inline table, say), it
says what to change by hand.

**`click_visual`, `read_visual` or `run_task` are missing.** They appear only when their
keys are set. GUI apps don't get your shell's variables; the server borrows them from
your login shell when it can (see [model keys under GUI
apps](mcp.md#model-keys-under-gui-apps)). If your keys are set somewhere a login shell
doesn't read, put them in the server's `env` config.

**The caller reads its own terminal.** Pass `app` to `observe`. Without it, axline reads the
frontmost app.

**The overlay gets in the way.** Set `AXLINE_OVERLAY=0` in the server's environment.

## Errors in replies

| Reply | Meaning | What to do |
| --- | --- | --- |
| `unknown ref` | That element is no longer on screen | Use a ref from the latest reply |
| `did not change` | The action had no visible effect | Pick another element, use the menu or a shortcut. Don't repeat it |
| `accessibility info is sparse here` | The app exposes little to accessibility (canvas, games, some Electron apps) | `screenshot` then `click_at`, or `click_visual` / `read_visual` |
| `… was launched but is not running` | The app quit on start or is still loading | Retry `open_app` once, then report it |
| `no app named …` | macOS couldn't find an app by that name | Use the name the app has in the Applications folder |
| `not clicked: … is at its position` | The element needs a real click, but another window, sheet, popover or menu covers it, or it is scrolled out of view. Nothing was sent | Close or answer what covers it, or scroll the element into view, then observe again |
| `press failed (accessibility error …), but it may still have reached the app` | The app answered the press with an error that doesn't say whether it acted, so no click was sent in its place | Observe before trying again, so the press isn't done twice |
| `refused: keyboard focus is in a password field` | `type` without a `ref` while a password field has focus. Nothing was typed | Pass the password field's ref, or press the field you meant first |
| `refused: … locks the screen` (or logs out, opens the Force Quit window, empties the Trash) | A system shortcut, or a menu item with one, or the Apple menu's Sleep, Restart, Shut Down, Lock Screen or Log Out. Nothing was sent | Reach the goal another way. If you really want it, set `AXLINE_ALLOW_SYSTEM_KEYS=1` ([configuration](configuration.md#safety)) |
| `refused: … is on the user's list of apps axline must not use` | The app is in `AXLINE_DENY_APPS`. Nothing was read or sent | Remove it from the list if axline should use it |
| `refused: … is a system process` / `… runs only in the background` | `loginwindow` and `WindowServer` are never driven; apps without a Dock icon can't be observed | Name an app that has a Dock icon |
| `unknown modifier "…"` | A key combination with a modifier other than `cmd`, `shift`, `option` (`alt`) or `ctrl`. Nothing was sent | Use those names |
| `… quit: it is no longer running` | Over MCP, the app being worked on quit (after `cmd+q`, say); the screen below it is the app in front now | Observe the app you want next |

## Known limits

- **Electron apps that expose no page content.** Clicks on web content in them are
  unverified.
- **Safari Reader mode** hides parts of a page (a Wikipedia infobox, for example) from
  `find_text`. Turn it off with View > Hide Reader, then search again.
- **Calculators** apply operator precedence and have no parentheses. Press `=` to get
  intermediate results first.
- **Intel builds** start with the release after 0.8.0. They are cross-built on Apple
  silicon and checked under Rosetta, not on an Intel Mac.

## Reporting a bug

Open an issue with the [bug report
template](https://github.com/kadaliao/axline/issues/new/choose). Include:

- the output of `axline --version` (from a checkout, `bun src/cli.ts --version` in `core/`,
  plus `git rev-parse --short HEAD`) and your macOS version;
- how you ran it: the CLI, or MCP and which host;
- the output of `axline doctor` (its first line is the same version line);
- the goal or the tool calls, and what happened.

Screen text, screenshots and the action cache show what was on your screen. Remove
anything private before you post them.
