# 05. Electron apps and dense windows

- **Status:** planned
- **Priority:** P1
- **Depends on:** 01 (Electron task), 04 (web view checks) help but aren't required
- **Size:** two sessions: Chromium accessibility and child reads (steps 1 and 2) first,
  then drill-down, search and tab strips (steps 3 to 5)

## Why

- Many apps people want to drive are Electron or Chromium-based: Slack, VS Code, Notion,
  Obsidian, Discord, DeepSeek Harness itself. Today they often come back as "accessibility
  info is sparse here", and the caller falls back to screenshots and coordinates. That
  throws away axline's main advantage.
- Dense windows hit the element budget: `collect` stops at 400 elements, depth 40, or
  3 s. The caller then sees part of the window and has only `find_text` to get at the
  rest.

## What agent-desktop does

- **Detecting Chromium apps.** An app is Chromium-based when its bundle has
  `Contents/Frameworks/Electron Framework.framework` or `Chromium Embedded
  Framework.framework` (`crates/macos/src/system/renderer_kind.rs`).
- **Turning on their accessibility tree.** It sets `AXManualAccessibility = true` on the
  application element, falling back to `AXEnhancedUserInterface = true` with a 2 s
  settle, and reads the attribute back to confirm (`tree/renderer_probe.rs`,
  `system/renderer_activation.rs`).
- **Drilling into dense windows.**
  - `snapshot --skeleton` reads at most 3 levels. A container cut at the boundary gets
    `children_count`, and a ref if it is identifiable.
  - `snapshot --root REF` re-reads only that subtree (default depth 10, maximum 50) and
    replaces that region's refs.
  - A drill is all or nothing: an incomplete read is a `TIMEOUT`, not a partial list.
  - Children are read in pages of 128, with up to 3 attempts across `AXChildren`,
    `AXChildrenInNavigationOrder` and `AXContents` (`tree/query/child_source.rs`).
- **Their own guidance** is to map dense apps first and then drill into one region.

## What Orca does

[Orca](https://github.com/stablyai/orca) (MIT) ships `orca computer`, a CLI that reads an
app's accessibility tree as text with element indexes. Sources: its agent guide
([`src/cli/skills/guides/orca-computer-use.md`](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orca-computer-use.md)),
its [docs page](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/computer-use.mdx)
and the macOS driver under `native/computer-use-macos/Sources/`. Paths below are from
that repository as read on 2026-12-14; check them again before porting, since it changes
daily.

- **Search instead of reading everything.** `get-app-state --query <text>` prints only the
  elements whose line contains the text (case-insensitive), together with their
  ancestors, so the match shows where it sits. Indexes are the same as in the full tree,
  so the caller can act on a match at once. `--max-elements <n>` caps how many lines are
  printed. Both only narrow the output.
- **Every cut is marked where it happens.** A read stops at `maxNodes` (1,200) or
  `maxDepth` (64) (`TreeRenderer` in `OrcaComputerUseMacOS/main.swift`). Each place where
  children were left out gets a line `... N more not shown (snapshot limit)`, indented
  like the children it stands for, and the reply carries `truncation.truncated`.
- **Re-reading one subtree.** `get-app-state --element-index <n>` reads only that
  element and its descendants, with the full limit. Elements already shown keep their
  indexes; the hidden ones get new ones and can be acted on. This is agent-desktop's
  `--root`. The next action reply shows the whole window again, so the guide tells agents
  to read the subtree again before acting on another hidden element.
- **Long browser tab strips are collapsed.** When a tab bar (a scroll area, or an
  element described as "tab bar") holds 10 or more tabs (`AXTab`, or role description
  "tab"), only the selected tab is kept, plus a marker saying how many were left out
  (`tabStripCompaction` in `SnapshotRendering.swift`). The guide tells agents to treat
  that as intentional noise reduction.
- **Groups without content are elided.** An `AXGroup` or `AXUnknown` with no name, no
  traits, no meaningful actions and no text is skipped and its children move up
  (`shouldElide`). axline already lists only actionable roles and text, so this changes
  nothing for it.
- **App notes.** The guide warns that Slack and other virtualized chat lists can expose
  stale rows that lag behind the screen after scrolling, and tells agents to check the
  screenshot when the two disagree. Plan 14's text recognition gives axline a way to check
  this without an image.

## Current state in axline

- No Chromium detection and no `AXManualAccessibility`.
- `inWebArea` marks elements under `AXWebArea`, so `press` clicks them for real.
- `renderHead` adds the "sparse" line when fewer than 5 elements are labeled.
- `collect` reads only `kAXChildrenAttribute`. The caps are `out.count > 400`,
  `w.depth > 40` and a 3 s `collectDeadline`. Lists show only visible rows (or the
  first 30), plus a "showing N of M rows" line.
- When the 400-element cap, the depth cap or the deadline stops `collect`, it just
  returns. Nothing in the reply says the window was cut, or where.
- `findText` (`main.swift`) searches the whole focused window with its own budget
  (20,000 nodes, depth 80, 40 hits) and returns text with context from up to three
  ancestors. Hits are strings, not refs: to act on what it found, the caller still needs
  the element in the list.
- Tabs (`AXTab`) and radio buttons are interactive roles, so every tab of a browser
  window with many tabs is a line. How Safari and Chrome expose their tab bars to axline
  has not been checked.

## Plan

1. **Chromium accessibility.** On the first observe of an app, detect Chromium as
   agent-desktop does. Set `AXManualAccessibility` (or `AXEnhancedUserInterface`), wait
   until the tree fills in (poll the element count for up to 2 s), and cache the result
   per process.
   - Note in `observe` output when axline turned it on, once.
   - Set `AXLINE_ELECTRON_A11Y=0` to skip it.
   - Measure the memory and CPU cost on one big app: Chromium builds its whole
     accessibility tree once this is on.
2. **Child reads.** Fall back to `AXChildrenInNavigationOrder`, then `AXContents`, when
   `AXChildren` is empty or fails for a container that should have children.
3. **Drill-down without new tools.** `observe {app, root: "e123"}` lists only that
   element's subtree, with its own budget, and keeps refs stable as today.
   - When the budget cuts a window, say so in the head line, the way lists already do:
     `(showing 400 elements; observe{root:"e…"} on a region for more)`.
   - Name the biggest cut containers there, so the caller knows where to drill. Orca
     marks every cut place; axline's lines aren't indented, so one head line naming the
     largest few cut containers by ref and count is the cheaper form. Compare the two on
     one dense window and keep the one that costs fewer turns.
   - A cut container needs a ref to be drilled into. Give one to the container nearest
     each cut, even when its role isn't listed today (as the list hint does for tables).
   - Change replies stay relative to what the caller last saw (`lastObs` in `mcp.ts`).
     Decide whether a drill read replaces it or is merged in, and test it.
4. **Search with refs.** `observe {app, query: "Downloads"}` lists only the elements
   whose line contains the text, searched across the whole window with `findText`'s
   budget instead of the 400-element one. This is Orca's `--query`. Unlike `find_text`,
   the hits are elements with refs, so the next call can act on one.
   - For context, add to each hit the label of its nearest labeled container (for
     example `e215 Button "Downloads"   (in: Outline "Sidebar")`), not whole ancestor
     lines: axline's list has no indentation to hang them on.
   - It shares the `lastObs` question with `root` above; settle both the same way.
   - Keep `find_text` for reading long text. Document when to use which, in the MCP
     instructions and the planner prompt.
5. **Browser tab strips.** Look at how Safari and Chrome tab bars come out today. If a
   window with many tabs lists one line per tab, collapse a tab bar with 10 or more tabs
   (Orca's threshold) to the selected tab plus one line such as
   `(23 other tabs not listed: observe{query} finds one)`. Measure the line count before
   and after with 30 tabs open.
6. **Bench.** Add an Electron task to `core/bench/tasks.ts` and to the vs-benchmark (for
   example: open a file in VS Code with its command palette, or send a message to
   yourself in Slack), skipped when the app isn't installed. Add a dense-window task
   (System Settings > Privacy & Security, or a long Safari page).

## Out of scope

Chrome DevTools Protocol access. agent-desktop's `launch --cdp` opens an unauthenticated
loopback DevTools port and leaves page-level control to another tool. axline stays
accessibility-only.

## Done when

- In at least two Electron apps that are sparse today, observe lists their controls and
  `press` and `type` work on them. Record before and after element counts.
- `observe{root}` and `observe{query}` are documented in concepts and MCP docs (both
  languages), in the MCP server instructions and in the planner prompt, and covered by
  tests in `screen.test.ts` / `driver.test.ts` where they touch the core.
- A window cut by the element budget says so in its head line, with refs to drill into.
- A browser window with 30 tabs open lists the tab bar in at most two lines, or the plan
  records why that wasn't needed.
- The new bench tasks pass, and the "sparse" fallback note in troubleshooting is
  updated.
