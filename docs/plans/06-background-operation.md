# 06. Working without taking focus

- **Status:** planned
- **Priority:** P1. This is agent-desktop's biggest advantage over axline.
- **Depends on:** 04 (to check), 01 (disturbance numbers)
- **Size:** three sessions. Ship the measurement and the policy first, then move actions
  over one by one (step 3), then the pid-posted input of step 4.

## Why

Today axline takes over the screen. Every non-quiet `observe` raises the app and its window
(`bringForward`). Keys, typing that falls back to the keyboard, menus, scrolling, web
clicks and `click_at` all bring the app forward first (`focusTarget`). Web clicks and
`click_at` also move the pointer, though it is put back afterwards.

Under MCP the user usually works in another window while their agent runs; the agent's
own terminal is frontmost. Each raise interrupts them and can send their typing into the
wrong app.

## What agent-desktop does

- **Interaction policy:** two switches, `allow_focus_steal` and `allow_cursor_move`.
  - Headless (both off) is the default; `--headed` turns both on.
  - A headless action with no semantic path fails with `POLICY_DENIED` or
    `ACTION_NOT_SUPPORTED`. It never falls back to physical input quietly
    (`crates/core/src/actions/interaction_policy.rs`).
- **Semantic paths it uses on macOS without focus:**
  - **press:** `AXPress` (and the rest of the chain in plan 03).
  - **set-value:** set `AXValue`, or step with `AXIncrement`/`AXDecrement`.
  - **type:** write `AXSelectedText`.
  - **focus:** set `AXFocused`.
  - **scroll:** `AXScrollToVisible`, `AXScroll*ByPage`, or the scroll bar's `AXValue`.
  - **native menus:** `AXPress` on the menu items, without activating the app.
  - **double-click:** `AXOpen` only.
- **Keys** (`system/key_dispatch.rs`):
  - A shortcut with modifiers is resolved to the menu item whose
    `AXMenuItemCmdChar`/`AXMenuItemCmdModifiers` match, and that item is pressed. The
    search is capped at 2,048 nodes, depth 8.
  - A bare `return` or `escape` becomes `AXConfirm` / `AXCancel` on the focused element.
  - Anything else goes to the app's process with `CGEventPostToPid`, after waiting up to
    500 ms for the app to report a focused element.
  - Quitting combinations need `--force`.
- **Headed input checks focus first.** The window must be main and the app frontmost.
  It sets `AXFocused`, polls up to 500 ms until the focused element is the target, and
  checks again before every chunk of typed text (`actions/physical_keyboard.rs`).
- **One input at a time.** A per-user `flock` serializes dispatch between processes
  (`session/interaction_lease.rs`).

## What Orca and cua-driver do

[Orca](https://github.com/stablyai/orca)'s `orca computer` (MIT) goes further than
agent-desktop: on macOS every action runs in the background unless the caller passes
`--restore-window`, and that includes pointer and key input, not only accessibility
actions. Sources: its agent guide
([`src/cli/skills/guides/orca-computer-use.md`](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orca-computer-use.md))
and `native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/`, read on 2026-12-14.

- **Pointer events go to the app, not the screen** (`BackgroundInputTransport.swift`).
  Mouse events are posted to the app's pid (`CGEvent.postToPid`) instead of the HID tap,
  so the real pointer doesn't move and the app isn't activated. AppKit drops such events
  unless they carry the target window's number in event field 51 and a window-local
  location, which Orca sets through the private `CGEventSetWindowLocation` (SkyLight).
  Down and up are about 28 ms apart, because WindowServer can drop an up that follows its
  down too closely. Scroll-wheel events are stamped the same way.
- **A temporary key window for WebKit.** Safari and WKWebView content ignores the first
  click into a window that isn't key. For clicks that land in WebKit content (found by
  walking up to an `AXWebArea` that has no `ChromeAXNodeId` attribute), Orca makes the
  window key without raising or activating it, by posting focus and make-key event
  records with the private `SLPSPostEventRecordTo`, then defocuses it afterwards. The code
  credits the record layout to yabai and cua. Chromium accepts stamped clicks without
  this, and Orca avoids the scope there on purpose: it fires the app's own
  became-active code (Slack marks messages read).
- **Keys** are pid-posted inside the same key-window scope. Shortcut chords carry no
  Unicode string, because AppKit matches menu key equivalents only then; typed text
  carries the string on key-down only, because Electron inserted it twice otherwise. If
  the app is already active and the target window isn't its key window, Orca refuses
  instead of changing the user's key window.
- **Private symbols are resolved at run time** with `dlsym` (SIP stays on). When one is
  missing, background pointer input reports itself unavailable instead of failing
  silently.
- **What it refuses in the background** (`ForegroundEffect.swift`, whose comment says the
  design follows agent-desktop's `background_effect.rs`, Apache-2.0): right-clicks and
  Control-clicks, presses on pop-up buttons, menu buttons and native combo boxes, and
  buttons whose title ends in an ellipsis ("Save…"), which usually open a dialog. Nothing
  is sent, and the error says to use `set-value` on a pop-up instead. The guide also lists
  what ignores background pointer events and so needs the foreground: drags in Chromium
  and Electron apps (a code comment says Chromium reads the held button from the hardware
  state) and apps that read the hardware pointer (games, OpenGL/Metal views, Java/Tk).
- **Every result says how it was delivered:** `action.delivery` is `background` (the
  user's front window stayed put) or `foreground`.
- **Foreground needs the user's consent.** `--restore-window` brings the app forward and
  uses the real pointer, which goes back afterwards. The guide tells agents never to add
  it on their own, not even to recover from an error that mentions it: stop, tell the
  user which action needs the foreground and why, and retry only after they agree.
- **Starting apps.** `launch-app` starts an app without activating it
  (`NSWorkspace.OpenConfiguration` with `activates` off) and leaves a running app alone.
  Some Electron apps still bring their own window forward; `delivery` says so.
- **Windows the user can't see.** `list-windows` and `get-app-state` also read windows
  that are minimized, hidden, on another Space or in another Stage Manager stage. Windows
  on other Spaces are missing from `kAXWindowsAttribute`; Orca finds them by scanning
  element ids with the private `_AXUIElementCreateWithRemoteToken`, the technique AltTab
  uses (`RemoteAccessibilityWindows.swift`, at most 0.5 s per app). Stage Manager is
  detected from the `com.apple.WindowManager` preferences and from window-server bounds
  that are thumbnail-sized (`StageManagerWindows.swift`). Element actions work on such
  windows; coordinate clicks, scrolls, drags, keys and pastes are refused.

[cua-driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) (MIT; its
benchmark package is FSL-1.1-MIT) is described as a "background computer-use driver"
that "drives native macOS apps without stealing focus" (its README). Its
[macOS background input plan](https://github.com/trycua/cua/blob/main/libs/cua-driver/docs/macos-background-input-v1-plan.md)
orders the routes as semantic accessibility first, then an exact browser target, then a
window-local pointer event to an exact `(pid, CGWindowID)`, then pid keyboard input with
an independent proof that it arrived, and refuses when none is safe. It never falls back
to global HID input in background mode. The SkyLight code is in
`libs/cua-driver/rust/crates/platform-macos/src/input/skylight.rs`; it was not read for
this plan. Orca's
[task benchmark](https://github.com/stablyai/orca/blob/main/config/benchmarks/computer-use/README.md)
compares itself with cua-driver 0.38.0 on Linux and Windows only, so neither project
publishes macOS interference numbers that axline could compare with.

All of this rests on private, undocumented interfaces. They work on current macOS
(Orca ships them), but a macOS update can break them, so each path needs the run-time
check Orca has and a test on every new major macOS.

## Current state in axline

- `bringForward()` / `focusTarget()` in `main.swift`. `observe` calls `bringForward()`
  unless `quiet`.
- `type` already inserts through `AXSelectedText` (`insertText`) when it can. A comment
  above `send()` records why keys go to the frontmost app: "Posting straight to the
  app's pid drops typed text in apps like Notes."
- `menu` calls `focusTarget()` before `pressMenu`, which then uses `AXPress`.
- Web content: `press` does `focusTarget()` and a real click, because pages ignore
  `AXPress`.
- Every pointer event goes through the HID tap (`clickAt`, `realClick`, `scroll`, all
  with `.cghidEventTap`). `scroll` moves the real pointer over the target, posts the
  wheel and warps it back after 100 ms. `click_at` and `realClick` do the same.
- `open_app` runs `/usr/bin/open -a`, then calls `bringForward()` on purpose ("An app
  launched for a background process like this one may stay behind (Chess did), so bring
  it forward ourselves"). `open_url` waits until the handling app is in front.
- `observe` reads the window from the app's focused window, main window or
  `kAXWindowsAttribute`. Windows on other Spaces aren't in that list, so axline can't see
  them. Minimized and hidden windows haven't been tried.
- The helper itself never takes focus: `app.setActivationPolicy(.accessory)` in the
  main block.

## Plan

1. **Measure first.** Using plan 04's fixture and the vs-benchmark disturbance numbers,
   list, per action, whether it changes the frontmost app or moves the pointer today.
2. **A policy setting:** `AXLINE_FOCUS` = `background`, `when-needed` (proposed default) or
   `always` (today's behavior).
   - **background:** never take focus or move the pointer. An action with no semantic
     path fails with a clear error naming the action, and the MCP instructions tell
     callers what to do.
   - **when-needed:** semantic paths in the background. Physical input brings the app
     forward, and the reply says so (`"via":"click", "focus":"took"`), so the caller and
     the user know.
   - **always:** today's behavior, for users who want to watch.

   Decide with the maintainer whether `observe` should still raise in `when-needed`. The
   overlay glow only helps when the window is visible.

   Orca makes background the only mode an agent can choose: foreground input needs a
   flag that its guide tells agents to add only after the user agreed. axline has no way to
   ask the user, so the user's setting is the consent. Two consequences:
   - Never add a per-call field that lets the model take the foreground. In
     `background`, the error names the action, says that it needs the foreground, and
     tells the caller to ask the user to change `AXLINE_FOCUS` (the MCP instructions say the
     same).
   - If step 4 makes pointer and key input work without focus in the fixture, Safari,
     Notes and one Electron app, propose `background` as the default instead of
     `when-needed`, and say why in the pull request.
3. **Move actions to semantic paths**, one per commit, each with a fixture test:
   - `observe` without raising;
   - `menu` without `focusTarget`;
   - `key` with modifiers resolved to a menu item;
   - `return` / `escape` as `AXConfirm` / `AXCancel` where the focused element supports
     them;
   - `scroll` through scroll bar values or `AXScrollToVisible`;
   - `set_value` with `AXIncrement`/`AXDecrement` for steppers and sliders;
   - other keys through `CGEventPostToPid`. Test this per app class first: it failed in
     Notes for typed text, and may work for single keys;
   - `open_app` with `NSWorkspace.OpenConfiguration` and `activates = false`, and the
     reply saying when the app came forward anyway (some Electron apps do). Check the
     Chess case from the comment in `open_app` again.
4. **Pointer and keys without focus**, as Orca does (see above), behind one switch
   (`AXLINE_BG_INPUT=0` turns it off) so it can be compared with today's path:
   - Clicks for web content and `click_at`, and the scroll wheel: post to the pid,
     stamped with the window number and a window-local location. Keep ~28 ms between down
     and up (Orca's figure; measure it).
   - A temporary key window, without raising, only for WebKit content (Safari, WKWebView)
     and for keys. Not for Chromium, where it fires the app's became-active code.
   - Keys and typed text: pid-posted inside the key-window scope; chords without a
     Unicode string, text with the string on key-down only. Retry Notes: nothing
     records how the failure in the comment above `send()` was produced, and the
     key-window scope may be what was missing. Not verified.
   - Resolve the private symbols with `dlsym` once at start-up. If one is missing, fall
     back to today's path in `when-needed` and refuse in `background`, and have
     `axline doctor` say which.
   - Look for an existing implementation to port before writing one: Orca's transport
     is MIT, so porting needs its copyright notice in the file; cua-driver's
     `skylight.rs` is MIT as well. agent-desktop (Apache-2.0) is the source both cite for
     the refusal rules.
5. **Refuse before sending.** In the background, refuse what would open a menu or dialog
   over the user's screen: presses on pop-up buttons, menu buttons and combo boxes,
   right- and control-clicks (plan 15), and buttons whose title ends in "…" or "...".
   The error says what to do instead (for a pop-up, `menu{ref, path}` from plan 10, or
   `set_value` where the pop-up's value is settable; that varies by app and has to be
   tested). In `when-needed` the same actions take the foreground and say so.
6. **Web content.** Try `AXPress` first and confirm with the screen diff that something
   changed before falling back to a click. Pages that react to `AXPress` (some do
   via accessibility clicks) then never take focus.
7. **Report delivery measured, not assumed.** Step 2's `"focus":"took"` comes from
   checking whether the user's frontmost app changed during the action, as Orca's
   `action.delivery` does, not from which code path ran: some apps bring themselves
   forward from a background click. It shows only when focus was taken, to keep replies
   short.
8. **Optionally give focus back.** After an MCP `act` that had to take focus, return it
   to the app that had it before (`AXLINE_FOCUS_RESTORE=1`). Measure whether this helps or
   just flickers.
9. **Windows the user can't see** (optional, last). Minimized and hidden windows: check
   whether `observe` reads them and whether `press` and `set_value` work there. Windows
   on other Spaces need Orca's remote-token scan, a private API that numbers elements by
   guessing ids. Only do it if users ask; note it in known limits otherwise.
10. **Docs.** Concepts (a "focus" section), configuration, MCP and README safety text,
    all in both languages. Mark it in the changelog under *Changed*, because default
    behavior changes.

## Out of scope

Running inside a VM or sandbox (agent-desktop has macOS VM sandboxes). Worth a separate
plan later if users want isolation.

## Done when

- The fixture suite shows `press`, `set_value`, `type` (native fields), `menu`,
  shortcut keys with a menu equivalent, and `scroll` running without changing the
  frontmost app or moving the pointer.
- The vs-benchmark disturbance count drops, and pass rate and turns don't get worse.
- `AXLINE_FOCUS=background` refuses physical input with a clear message.
- With step 4 on, a click in a Safari page, a click in an Electron app, `click_at` and a
  scroll run without changing the frontmost app or moving the pointer, or the plan
  records which of them don't and why.
- `open_app` of a closed app leaves the user's app in front, except for apps that bring
  themselves forward, which the reply names.
- The refusals of step 5 are covered by fixture tests (pop-up button, button ending in
  "…").
