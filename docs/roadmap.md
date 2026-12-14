# Roadmap

**English** · [简体中文](roadmap.zh-CN.md)

Where axline is going, and in what order. Each item has a plan in [plans/](plans/README.md),
written so that one session can implement it.

- [Positioning](#positioning)
- [What we keep](#what-we-keep)
- [What we learn from others](#what-we-learn-from-others)
- [Plans](#plans)

## Positioning

axline is the macOS operation layer that costs its caller the fewest turns and tokens, plus
a built-in agent that runs on any OpenAI-compatible model.

[agent-desktop](https://github.com/vercel-labs/agent-desktop) is broader: three
platforms, 75 MCP tools, sessions, traces, sandboxes, a C library, and a large team. axline
doesn't try to match that breadth. In the
[2026-11-16 comparison](benchmarks.md#compared-with-agent-desktop), the same model on
the same tasks needed, with axline, about half the time, a third of the tool calls and a
tenth of the input tokens. Both passed every run. The plans below keep that lead and
close the gaps the comparison showed.

[Orca](https://github.com/stablyai/orca)'s `orca computer` is the closest to axline in
approach: a CLI that reads the accessibility tree as text, runs actions in the
background by default, and checks what each action did. It is part of a larger app and
covers three platforms. It hasn't been benchmarked against axline; what it does better is
listed below.

## What we keep

These hold the design together; plans must not trade them away.

- **One call does and shows.** An `act` reply says what changed, so callers rarely need
  a separate look.
- **A small tool surface.** Three core MCP tools. agent-desktop's 75 tool definitions add
  about 42k characters to every request. New abilities go into existing tools as actions
  or fields.
- **Text a small model can follow.** One line per element, short replies, words that say
  which refs still hold.
- **Measured.** Every change is checked with `core/bench/` and the comparison benchmark
  before and after.

## What we learn from others

Each plan says what these projects do, with links to the code or docs it was taken
from. Their licenses allow porting (agent-desktop is Apache-2.0; Orca, cua-driver,
Peekaboo, ghost-os, macbeth and native-devtools-mcp are MIT), but the plans describe
techniques; code that is ported keeps its notice.

### From agent-desktop

| Area | What it does | Plan |
| --- | --- | --- |
| Opening items | Click is a chain of fallbacks (AXPress with a selection check, AXOpen, selecting through the container…) | [03](plans/03-open-items.md) |
| Testing | A fixture app whose controls report what happened, for deterministic end-to-end tests | [04](plans/04-fixture-app.md) |
| Electron | Turns on Chromium's accessibility tree (`AXManualAccessibility`); skeleton and drill-down for dense windows | [05](plans/05-electron-and-dense-apps.md) |
| Focus | Works in the background by default; physical input only when allowed, never as a silent fallback | [06](plans/06-background-operation.md) |
| Safety | Never reads password field values; refuses some system processes | [07](plans/07-safety.md) |
| Install | One-line install, builds for both architectures, checksums | [08](plans/08-distribution.md) |
| Results | Per-action delivery (verified, unverified, not delivered), error codes with retry advice | [09](plans/09-delivery-and-errors.md) |
| Surfaces | Context menus, popovers, menu bar extras, window ids | [10](plans/10-surfaces-and-windows.md) |
| Waits | Waits on text, element state or events | [11](plans/11-waits.md) |
| Traces | JSONL traces with redaction | [12](plans/12-traces.md) |
| Shell | Every command works from the shell, with sessions | [13](plans/13-cli-sessions.md) |

### From Orca and others

| Area | Who | What it does | Plan |
| --- | --- | --- | --- |
| Focus | [Orca](https://github.com/stablyai/orca), [cua-driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) | Background by default, pointer and keys included: events posted to the app's process and stamped with the window, a temporary key window for WebKit. Refuses background actions that would open a menu or dialog over the user; foreground only after the user agrees | [06](plans/06-background-operation.md) |
| Dense windows | Orca | Search the tree for a text and get matches you can act on; mark where a read was cut; collapse long browser tab strips | [05](plans/05-electron-and-dense-apps.md) |
| Results | Orca | Typed text, toggles and scrolls read back after each action; disabled or covered elements refused before anything is sent; every error code says what to do next | [09](plans/09-delivery-and-errors.md) |
| Safety | Orca, agent-desktop | Shortcuts that lock the screen, log out, open Force Quit or empty the Trash are refused unless explicitly allowed | [07](plans/07-safety.md) |
| Sparse windows | [Peekaboo](https://github.com/openclaw/Peekaboo), [macbeth](https://github.com/wende/macbeth), [native-devtools-mcp](https://github.com/vectora-foundry/native-devtools-mcp) | Text and its position read from a window capture with Apple's Vision framework: on the Mac, offline, no model key | [14](plans/14-local-ocr.md) |
| Screenshots | [ghost-os](https://github.com/ghostwright/ghost-os), Peekaboo, Orca | Numbered marks on the image, so a caller picks a mark instead of computing a point; size and JPEG options | [14](plans/14-local-ocr.md) |
| Input | Orca, ghost-os | Drag, hover, right, middle and modifier clicks, an element's own accessibility actions, paste for long text | [15](plans/15-pointer-and-paste.md) |
| Setup | Orca, [iFurySt/open-computer-use](https://github.com/iFurySt/open-computer-use) | One command per client to register the server; a skill whose stub loads a guide that matches the installed version | [16](plans/16-client-setup-and-skill.md) |
| Testing | Orca | A benchmark that samples focus, pointer and clipboard every few milliseconds around a sentinel window (Linux and Windows so far) | [01](plans/01-vs-benchmark.md) |

What we don't copy:

- a tool or command per verb: agent-desktop's 75 tools and the JSON envelope on every
  reply, Orca's separate `click`, `set-value`, `type-text`, `press-key`, `hotkey`,
  `paste-text`, `drag` and so on, and ghost-os's 29 tools. axline keeps three core tools and
  adds actions and fields;
- private-API element tokens: axline keeps refs alive in one helper process (Orca uses
  remote tokens only to find windows on other Spaces; plan 06 lists that as optional);
- Chrome DevTools access to Electron apps;
- Windows, Linux and the C library, which agent-desktop, Orca and cua-driver all have;
- local grounding models (ghost-os downloads a 3 GB one): text recognition covers text
  without a download, and `click_visual` covers the rest;
- learning by demonstration and shareable recipes (ghost-os). Watching the user needs
  Input Monitoring and an event tap, and recorded steps name elements by role and label
  in the user's language and app version, so they rarely carry over to another Mac.
  axline's action cache already replays repeated goals. A small part may still be worth
  doing with any change to `cli.ts`: an `axline cache show` that prints a cached task's
  steps, so users can read what will be replayed.

## Plans

In implementation order.

| # | Plan | Priority | Depends on | Status |
| --- | --- | --- | --- | --- |
| 01 | [Reproducible comparison benchmark](plans/01-vs-benchmark.md) | P0 | – | planned |
| 02 | [CI and a version command](plans/02-ci-and-version.md) | P0 | – | done |
| 03 | [Opening items in Finder and file views](plans/03-open-items.md) | P0 | (01) | done |
| 04 | [Fixture app and local end-to-end tests](plans/04-fixture-app.md) | P1 | – | done |
| 05 | [Electron apps and dense windows](plans/05-electron-and-dense-apps.md) | P1 | (01, 04) | planned |
| 06 | [Working without taking focus](plans/06-background-operation.md) | P1 | 04, 01 | planned |
| 07 | [Password fields and protected apps](plans/07-safety.md) | P1 | 04 | in progress |
| 08 | [Homebrew and Intel builds](plans/08-distribution.md) | P1 | 02 | in progress |
| 14 | [Local text recognition for sparse windows](plans/14-local-ocr.md) | P1 | (05, 01) | planned |
| 16 | [Client setup and an agent skill](plans/16-client-setup-and-skill.md) | P1 | (08) | in progress |
| 09 | [Per-action results and error codes](plans/09-delivery-and-errors.md) | P2 | 04, 03 | planned |
| 10 | [Context menus, popovers, menu bar extras, windows](plans/10-surfaces-and-windows.md) | P2 | 04 | planned |
| 15 | [Drag, hover, other clicks, element actions and paste](plans/15-pointer-and-paste.md) | P2 | 10, (06, 04) | planned |
| 11 | [Waiting for a condition](plans/11-waits.md) | P2 | (04) | done |
| 12 | [Trace recording](plans/12-traces.md) | P2 | 07 | planned |
| 13 | [Using axline from the shell](plans/13-cli-sessions.md) | P3 | 09 | planned |

Dependencies in parentheses help but aren't required. [plans/README.md](plans/README.md)
describes how to pick up a plan and what to update when it is done.

Plans 14 to 16 came from the comparison with Orca and others. 14 follows 05 because
turning on Chromium's accessibility tree may leave fewer windows sparse, which tells
text recognition what it is for; it comes before 09 because it is the largest gain for
callers without a vision key. 16 is small and helps every new user, so it comes as soon
as installing is settled (08). 15 needs 10's context menus and is the least often
needed, so it follows 10.
