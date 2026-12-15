# Changelog

**English** · [简体中文](CHANGELOG.zh-CN.md)

All notable changes to axline, called open-computer-use (command `ocu`) up to 0.7.2.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [semantic versioning](https://semver.org/). Before 1.0, a minor version may change the
screen format or tool behavior; such changes are listed under **Changed**.

## [Unreleased]

## [0.9.1] - 2026-12-15

Screenshots show what floats over a window, which the built-in agent needs in apps that tell
accessibility little, such as WeChat.

### Changed

- A failed `axline run` prints why it stopped (`failed: stuck: …`), not only the time.
- The built-in agent's planner is told that `click_visual` finds its target by itself.
  It used to ask `read_visual` for the target's position first, several times over.

### Fixed

- Screenshots (`screenshot`, `click_visual`, `read_visual`) show the app's floating panels
  and pop-up menus. WeChat's emoji panel, a window of its own, was missing from the picture,
  so a click meant for an emoji landed on something else in the window.
- `open_app` and `observe` find an app by its name in another language than the system's:
  `微信` opens WeChat on an English system.
- When the built-in agent's planner repeats a question (`read_visual`, `find_text`) on an
  unchanged screen, it is told that it already has the answer, not that the question "had no
  visible effect", which kept it asking until the run was stopped.

## [0.9.0] - 2026-12-15

Password fields and a few system shortcuts are protected, `axline setup` connects an agent
with one command, and releases have an Intel build. The arm64 `axline` of 0.7.1 and 0.8.0
needed macOS 26; this one runs on macOS 13 again.

### Added

- Intel Macs: each release has an archive for Apple silicon (`macos-arm64`) and one for
  Intel (`macos-x86_64`), plus a `checksums.txt`. The Homebrew formula moves to both with
  this release. The Intel build is cross-built and checked under Rosetta; it has not been
  run on an Intel Mac.
- Releases are built by a workflow on a tag push, which runs the CI checks and leaves a
  draft release for the maintainer to publish. `scripts/release.sh` builds the same two
  archives on a maintainer's Mac. See [releasing](docs/releasing.md).
- `AXLINE_DENY_APPS`: apps axline must never read or use, by name or bundle id, for
  password managers and banking apps. `observe`, `open_app`, `open_url`, input while no
  app is observed, and `click_at` or `scroll` over such an app's window are refused.
- `AXLINE_ALLOW_SYSTEM_KEYS=1` lets through the shortcuts and menu items listed under
  *Changed*, for a task that needs exactly that.
- Over MCP, a reply says `<app> quit: it is no longer running` when the app being worked
  on quits, instead of showing the next app's screen as if nothing happened.
- `axline setup <client>` registers the MCP server in Claude Code, Codex, opencode, Cursor,
  Claude Desktop or Gemini CLI, with the path of the axline that runs it (the stable
  `/opt/homebrew/opt/axline/bin/axline` for Homebrew). It changes only its own entry, keeps
  comments, backs the file up, asks first, and renames old `ocu` entries of this tool.
  `axline setup` alone lists the clients and whether each has axline. See
  [MCP setup](docs/mcp.md#connect-your-agent).
- `axline guide` prints the guide for agents: the MCP server's instructions, from the same
  source as the server, then setup and troubleshooting.
- An agent skill, `skills/axline/SKILL.md`, that finds the binary and loads `axline guide`:
  `npx skills add kadaliao/axline --skill axline`.
- `axline doctor` and `axline setup` say which binary runs, and warn when the `ocu` on
  `PATH` is another program.

### Changed

- Password fields are listed as `SecureTextField`, with `[filled]` when they hold text,
  and never with a value. Before, they were listed as `TextField` with one masking
  character per typed one, which gave the password's length away, and `find_text` could
  find it.
- `type` without a `ref` is refused when a password field has focus: text goes into one
  only by its ref. With a ref, it is typed by the keyboard only.
- `key` refuses the shortcuts that lock the screen (`ctrl+cmd+q`), log out
  (`shift+cmd+q`), open Force Quit (`option+cmd+escape`) and empty the Trash
  (`shift+cmd+delete`), with any extra modifiers. `cmd+q` is still allowed. `menu`,
  `press` on an open menu's item and `click_at` on one refuse menu items with those
  shortcuts, in any language, and the Apple menu's Sleep, Restart, Shut Down, Lock Screen
  and Log Out, whose hidden alternates restart or shut down without asking.
- A key combination with an unknown modifier (`fn+cmd+q`) is an error. It used to be
  sent without that modifier.
- `observe` of `loginwindow` or `WindowServer` says they are system processes, and of an
  app without a Dock icon that it runs only in the background, instead of "app not
  running".
- The built-in agent blanks what it types into a password field in its log and step log,
  and doesn't cache such a run.

### Fixed

- `click_at` on an item of an open menu clicks that item. When the window had to be
  brought forward first, that closed the menu and the click landed on the window under
  it.
- The release `axline` needs macOS 13 again, as the README says. The arm64 builds of 0.7.1
  and 0.8.0 (the two that were checked) needed macOS 26, because they took the Bun runtime
  from the build Mac's own Bun (a Homebrew build for macOS 26); the helper was not affected. Releases now use Bun's published runtimes,
  and the build stops if a binary needs a newer macOS than the helper.
- The built-in agent shows the planner its reply when that reply isn't valid JSON, and asks
  for it again. Before, it asked the same question once more, `deepseek-chat` sent the same
  broken reply, and the run ended with `planner returned no JSON action`.
- `install.sh` leaves a folder alone when it is a link to somewhere else. With
  `~/.local/share/ocu` linked to Homebrew's copy, 0.8.0's installer replaced the files
  inside Homebrew's folder with links; it now says the folder is managed from there, and
  refuses to install into `~/.local/share/axline` when that is such a link.

## [0.8.0] - 2026-12-14

The project is renamed to axline, and setups made for `ocu` keep working. Also in this
release: a `wait` action, fixes for `press` sending a click where it shouldn't, and an
end-to-end test suite for the helper.

### Added

- `axline --version` (or `axline version`) prints `axline <version> (<arch>, helper <path>)`, and
  `axline doctor` prints the same line first. Bug reports ask for it.
- CI on every pull request and push to `master`: unit tests, typecheck, docs check and
  the helper build, on a hosted Apple silicon Mac.
- A `wait` action, alone or in a batch: `wait{text}` returns once a text shows,
  `gone: true` once it goes, and `wait{ref, state}` once an element is enabled, checked
  or selected. It only reads (quietly), keeps reading while the app or window is not up
  yet, and gives up after `timeout` seconds (default 30, at most 120) with `met: false`.
  The built-in agent's planner can use it too; a wait is never proof that a goal is met.
  See [waiting for a condition](docs/concepts.md#waiting-for-a-condition).
- End-to-end tests for the helper: `bun tests/e2e/run.ts` drives a fixture app with one
  of each control and checks what the app saw after every action, plus whether the
  action took focus or moved the pointer. What the helper can't do yet is marked as an
  expected failure, with the plan that fixes it. See
  [contributing](CONTRIBUTING.md#end-to-end-tests).
- opencode setup in `docs/mcp.md`: `opencode mcp add`, and the config by hand for
  opencode 2.x (`mcp.servers`) and 1.x.

### Changed

- **The project is now axline** (it was open-computer-use, command `ocu`). Another,
  larger project, iFurySt/open-computer-use, also installs a command called `ocu` and
  reports the same MCP server name, so the two collided. The command is `axline`, the
  helper `axline-mac`, the MCP server name `axline`, the Homebrew formula
  `kadaliao/tap/axline`, the archive `axline-<tag>-macos-<arch>.tar.gz` and the
  repository `github.com/kadaliao/axline`. MCP tool names and the screen format don't
  change. Existing setups keep working:
  - `OCU_*` variables are still read when the `AXLINE_*` one isn't set. The `AXLINE_`
    name wins when both are.
  - The action cache moves to `~/.cache/axline`: an existing `~/.cache/ocu` is moved
    there the first time it is used.
  - `install.sh` installs into `~/.local/share/axline` and links `~/.local/bin/axline`.
    When it finds an earlier install, it turns its `ocu` and `ocu-mac` into links to the
    new files and keeps `~/.local/bin/ocu` pointing at `axline`, so MCP configs and
    scripts that name the old paths run the new version. It touches nothing else and
    leaves another tool's `ocu` alone.
  - Run as `ocu`, it works as before. When stderr is a terminal it adds a one-line
    notice there that the name is now `axline`; never in `mcp` mode, never on stdout.

  To move over: use `axline` in scripts, rename `OCU_*` variables to `AXLINE_*`, and
  re-register the MCP server under the new path and name. See
  [moving from ocu](docs/troubleshooting.md#moving-from-ocu-to-axline).

- The version is kept only in `core/package.json`; the MCP server reads it from there.
  `scripts/release.sh` stops before building when its tag doesn't match.

### Deprecated

- The `ocu` command name, `OCU_*` variables, `~/.local/share/ocu` and `~/.cache/ocu`. They
  still work; a later release may drop them.

### Fixed

- `press` no longer sends a click that can land in another window. When the
  accessibility press can't be delivered, the click that replaces it now brings the app
  forward, is sent only when the element's own window is at that point, says so in the
  reply (`"via":"click"`) and puts the pointer back. When something covers the element,
  `press` and `open` refuse with an error that says what covers it, and send nothing.
  Before, the click went out wherever the element was, on top of whatever window was
  there, and left the pointer at it.
- A button that opens a modal dialog is pressed once. The accessibility press times out
  while such a dialog is up, which `press` took for a failure, so it clicked the button
  as well.
- `press` on an item of a column browser outside Finder (`NSBrowser`) selects it through
  accessibility, without a click.
- `find_text` in a long table or list returns the row it found. It could return the first
  30 rows of the table instead, without the hit.

## [0.7.2] - 2026-11-16

Reliability fixes found while re-running the benchmarks: a helper crash, and three ways
the built-in agent went wrong (stopping early, pressing the wrong element, looping).

### Fixed

- The helper no longer crashes when an element reports a frame with NaN or infinite
  numbers (seen in System Settings during a page change).
- The built-in agent no longer accepts `done` after the first of two steps when the
  goal names the second without quotes (for example a folder called `inner-x1`).
- A planner that copies the wrong ref no longer presses the wrong element: `press` and
  `open` steps now name the element's label, and the built-in agent checks it against
  the ref. With one element of that label, that element is used; otherwise the step is
  refused and the planner looks again.
- A planner that keeps sending an action that does nothing is told so more bluntly, and
  the task stops after four such turns instead of running to the step limit.
- In an open or save panel the planner goes to a folder by its path (`cmd+shift+g`)
  instead of clicking through the sidebar: 2 planner calls, where it took 10 to 15.

### Changed

- `docs/benchmarks.md` keeps only the comparison with agent-desktop, now a chart that
  the README also shows, and how to run the benchmarks.
- The benchmark closes the Safari tabs it opens, waits for a page that is still
  loading before it checks the outcome, and cleans up on an English system too.

## [0.7.1] - 2026-11-16

A fix for `open`, a Homebrew formula, and the comparison with agent-desktop run again:
with the same model on the same four tasks, ocu took 84 s, 29 tool calls and 270k input
tokens, agent-desktop 173 s, 73 calls and 2,145k tokens. See
[benchmarks](docs/benchmarks.md#compared-with-agent-desktop).

### Added

- `brew install kadaliao/tap/ocu` (Apple silicon).
- The comparison with agent-desktop, run again with 0.7.0, in `docs/benchmarks.md` and
  the README. In the Finder task ocu went from 22.6 s and 6.5 tool calls with a
  screenshot to 9.4 s and 3 calls with none.

### Fixed

- `open` on a row that has no open action of its own (a process in Activity Monitor)
  double-clicks it. It used to send cmd+down, which only file lists understand.

## [0.7.0] - 2026-11-16

Files in Finder can be selected and opened from every view, and the project gets its
documentation in English and Chinese. On five file-view tasks the built-in agent went
from 3 of 5 passed, 12.0 s and 10.4 planner calls a task to 5 of 5, 3.6 s and 2.8 calls.

### Added

- `open{ref}` action: a double click on a file, folder or row. It opens the file or goes
  into the folder, in Finder's four views and in open and save panels.
- Files in Finder's column, icon and gallery views are listed as `Cell "name"`. Before,
  column view listed them as text fields and the other two didn't list them.
- MIT license.
- Documentation in English and Chinese: a shorter README, and pages for concepts, MCP
  setup, the built-in agent, configuration, troubleshooting, architecture, benchmarks and
  releasing under `docs/`.
- Contributing guide, security policy, code of conduct, issue and pull request templates,
  and `AGENTS.md` for coding agents.
- A comparison with agent-desktop in `docs/benchmarks.md`, and a roadmap with one plan
  per piece of work in `docs/plans/`.
- `scripts/check-docs.ts`, which checks that every document has its Chinese counterpart
  and that relative links and anchors resolve.

### Changed

- `press` on a file in Finder's column, icon and gallery views selects it, as it already
  did in list view, and `extend` works there too. It used to report success and do
  nothing.
- `press` on a row or file that can't be selected falls back to a real click.
- Release archives also contain `README.zh-CN.md` and `LICENSE`.

## [0.6.0] - 2026-11-10

A speed release. The built-in agent passes 22/22 benchmark tasks at about 4 s and 2
planner calls each, against 20/22 at 9.8 s and 4 calls for 0.5.0. See
[benchmarks](docs/benchmarks.md).

### Added

- Elements carry their state (`[checked]`, `[mixed]`, `[selected]`, `[disabled]`) and
  value (`= "…"`), so callers no longer need a screenshot to read a checkbox.
- Observations report an open dialog or sheet and list its controls first. An `act`
  reply says when a dialog opens or closes.
- After a small change, an MCP `act` reply lists only what changed (`+` new, `~` changed,
  `-` gone).
- The built-in agent can finish with `done` + `expect`, checked on the screen without
  another planner call.
- Finder's Go menu opens standard folders in one step.
- `bench/perf.ts` and `bench/mcp-perf.ts` measure the helper and the MCP server without a
  model; the agent benchmark reports planner calls and time per phase.

### Changed

- Refs are stable: an element keeps its ref across observes, and a ref is never reused.
  A ref that is gone answers `unknown ref`.
- Refs start at `e101` and no longer reset on every reply. MCP callers may get change
  lists instead of the full screen; the server instructions describe both.
- The agent's batches continue past a screen change when the next steps don't depend on
  the new screen.

### Performance

- One accessibility round trip per element; the overlay no longer delays actions; fixed
  sleeps became checks. A press takes 3 ms instead of 174 ms.
- Screenshots are captured and scaled in process (no `screencapture` or `sips`).
- One shared wait for the screen to settle, with quiet re-reads.
- The Jev done check no longer adds seconds after the planner has answered.

### Fixed

- `type` without a ref inserts through accessibility into the focused native field, and
  waits for a field to take focus. Naming a new Finder folder right after cmd+shift+n
  now works.
- `open_app` and `open_url` return once the opened app is really in front, so later
  keystrokes in the batch reach it.
- Every action is refused while the screen is locked. Keystrokes used to reach the login
  field.
- A slider that moves by itself no longer keeps the screen from settling.
- `tab` after a screen change waits for a look at the new screen.

### Known limits

- Items in Finder's column and icon views can't be opened with `press`; use the Go menu
  or `open_url`.
- Web clicks in Electron apps that expose no page content are unverified.

## [0.5.0] - 2026-11-03

### Added

- MCP server instructions that explain the observe → act loop.
- `act` replies summarize what changed.
- A `screenshot` tool that needs no model key. Optional tools are hidden until their keys
  are configured.
- Observations list the app's other open windows.

### Changed

- Smaller screens and shorter waits for the screen to settle.

### Fixed

- The MCP server waits longer before reporting `did not change`, because page loads
  start late.
- The observed window is brought to the front.
- Electron apps launched from Electron hosts no longer quit on start.

## [0.4.3] - 2026-11-03

### Fixed

- Elements in web content (Electron apps, browsers) get real clicks, because those apps
  ignore the accessibility press.
- MCP callers are told when an action changed nothing.

## [0.4.2] - 2026-11-03

### Fixed

- A missing Accessibility permission is reported as such, and macOS is asked to prompt
  for it.
- Under GUI hosts, the MCP server borrows model keys from the login shell.
- Requests to the helper time out instead of hanging.
- The installer signs the installed binaries again.

## [0.4.0] - 2026-11-02

### Added

- A standalone release build (single binary plus helper, no Bun needed) and an
  installer.
- Setup for DeepSeek Harness as an MCP host.

## [0.3.0] - 2026-11-02

### Added

- MCP: target an app by name, and batch several actions in one `act`.
- `ocu doctor`.
- An action cache with parameters taken from the goal.

### Fixed

- Long lists are capped to the visible rows.
- A hint for Safari's Reader mode.

## [0.2.0] - 2026-11-02

### Added

- Screenshot fallback with a vision model: `click_visual` and `read_visual`.
- `note` and `find_text` actions.
- A guard against alternating between the same two actions.
- Harder benchmark tasks.

## [0.1.0] - 2026-11-02

First release: an accessibility-first computer-use agent for macOS, with a Swift helper,
a TypeScript core, a CLI and an MCP server.

[Unreleased]: https://github.com/kadaliao/axline/compare/v0.9.1...HEAD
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
