# 15. Drag, hover, other clicks, element actions and paste

- **Status:** planned
- **Priority:** P2. Each of these comes up in a minority of tasks, but when it does,
  axline has no way to do it at all.
- **Depends on:** 10 (context menus are listed and pressed there; this plan only adds
  the coordinate fallback). (06) decides which of these can run in the background, and
  (04) gives them fixture tests.
- **Size:** one session

## Why

`act` has eleven actions (`one` in `mcp.ts`): `press`, `open`, `set_value`, `type`,
`key`, `scroll`, `menu`, `open_app`, `open_url`, `find_text` and `click_at`. Tasks that
need any of the following can't be done:

- **Drag:** moving a file onto a folder, reordering a list, a slider without a settable
  value, selecting text with the mouse, a canvas.
- **Hover:** controls that appear only under the pointer (message actions in chat apps,
  web menus, a toolbar that fades in).
- **Other clicks:** right-click where `AXShowMenu` isn't offered, middle-click (open a
  link in a new tab), cmd- or shift-click by point (`press{extend}` covers selecting
  rows), a double click by point.
- **The element's own actions:** many elements offer more than `AXPress`: `AXIncrement`
  and `AXDecrement` on steppers and sliders, `AXShowMenu`, `AXPick`, `AXConfirm`,
  `AXCancel`, `AXRaise`, and app-specific ones. axline can only press.
- **Long text in web fields:** `type` falls back to one key event per UTF-16 unit for
  web content and text with line breaks. Long drafts are slow to type that way, and
  page scripts (autocomplete, mentions) can react to every key.
- **Horizontal scrolling:** `scroll` takes `up` or `down` only.

## What others do

- **Orca** ([stablyai/orca](https://github.com/stablyai/orca), MIT), from its agent guide
  ([`src/cli/skills/guides/orca-computer-use.md`](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orca-computer-use.md))
  and its macOS driver, read on 2026-12-14:
  - `click` takes `--mouse-button right|middle`, `--modifiers <chord>` and coordinates
    or an element. The guide says never to send separate modifier-down and modifier-up
    commands around a click, because an interruption can leave a modifier held.
  - `drag` goes from element to element or point to point. The background transport
    sends a down, ten drag steps 10 ms apart and an up, inside a temporary key window
    (`BackgroundInputTransport.drag`), because an `NSTextView` only tracks a drag
    selection in a key window. Chromium ignores it, so drags in Chromium and Electron
    apps need the foreground.
  - `perform-secondary-action --action <name>` runs one of the element's own actions.
    The tree line lists them as "Secondary Actions", filtered to the meaningful ones.
    `action_not_supported` tells the agent to pick one of the listed names. It runs the
    same background refusals as a click (`ForegroundEffect.ofAction`): `AXShowMenu`
    counts as opening a menu.
  - `paste-text` puts the text on the general pasteboard, sends `cmd+v`, waits 200 ms
    and puts the user's previous pasteboard items back if nothing else changed the
    pasteboard meanwhile (`withPasteboardText` in `OrcaComputerUseMacOS/main.swift`).
    The pasted text is then read back like typed text. The guide recommends it for long
    drafts in browser forms.
  - Orca has no hover.
- **ghost-os** ([ghostwright/ghost-os](https://github.com/ghostwright/ghost-os), MIT) has
  `ghost_hover` (move the cursor to an element or point for tooltips and hover
  effects), `ghost_long_press` (press and hold, for context menus, Force Touch previews
  and starting a drag) and `ghost_drag` (file moves, sliders, list reordering, text
  selection), each as its own MCP tool. Its scroll takes left and right too.
- **Peekaboo** ([openclaw/Peekaboo](https://github.com/openclaw/Peekaboo), MIT) has
  `drag` and `action` commands next to `click` and `scroll` (README command map); their
  details weren't read for this plan.

## Current state in axline

- `clickAt(p, count:)` in `main.swift` posts a `mouseMoved` and then left down/up pairs
  to the HID tap; `count` 2 is a double click (used by `open`). Only the left button,
  no modifier flags.
- `click_at{x,y}` calls `focusTarget()`, clicks, and warps the pointer back after
  30 ms. `realClick` does the same at an element's centre.
- `press{ref, extend}` adds to a selection through `AXSelectedRows` /
  `AXSelectedChildren`, not by a cmd-click.
- `opener()` reads `AXUIElementCopyActionNames` to find `AXOpen`; nothing else reads an
  element's action list.
- `type` (keyboard path) posts one key-down and key-up per UTF-16 unit, with no pause,
  after `focusTarget()`.
- `scroll` posts a vertical wheel event only (`wheel1`), after moving the pointer over
  the target, and warps it back after 100 ms.
- Nothing touches the pasteboard.

## Plan

New abilities go into `act` as fields and actions, as the roadmap's "What we keep"
asks. Two new action names (`drag`, `hover`); everything else is a field.

1. **More clicks by point.** `click_at{x, y, button?: "right" | "middle", modifiers?:
   ["cmd", "shift", "option", "ctrl"], count?: 1 | 2 | 3}`.
   - Modifiers ride on the mouse events' flags. axline's `postKey` presses modifiers down
     for real because flags alone left a modifier "held" for keys; test whether clicks
     have the same problem before choosing, and never leave a modifier down if the
     click fails halfway.
   - A right click that opens a context menu is listed by plan 10's surfaces; this plan
     only sends it. For listed elements, plan 10's `menu{ref}` (with `AXShowMenu`) stays
     the first choice, and the MCP instructions say so.
2. **Modifier clicks on refs.** `press{ref, modifiers}` sends a real click with those
   modifiers at the element (it can't be an `AXPress`). Keep `press{ref, extend}` as
   the way to add to a selection; document that `modifiers` is for links and apps that
   give cmd-click its own meaning.
3. **The element's own actions.** `press{ref, ax: "AXIncrement"}` runs that action
   instead of `AXPress`. If the element doesn't offer it, the error lists what it does
   offer (one `AXUIElementCopyActionNames` call).
   - Don't add the action list to every element line, as Orca does: it is one more call
     per element on every read. Measure with `bench/perf.ts` before considering it, and
     consider it only for elements whose actions go beyond press.
   - `ax: "AXShowMenu"` is plan 10's context menu; let plan 10 use this instead of a
     second path.
4. **Drag.** `drag{ref?, x?, y?, to?, to_x?, to_y?}`: from an element's centre or a
   point, to another element or point.
   - Today's path: `focusTarget()`, move to the start, down, about ten
     `leftMouseDragged` steps (Orca uses ten, 10 ms apart), up, warp the pointer back.
     Some targets want a pause after the down before they start a drag (ghost-os's
     long press exists for that); add `hold_ms` only if a fixture test needs it.
   - After plan 06: the pid-posted path inside a temporary key window for AppKit
     targets; Chromium and Electron drags need the foreground, so refuse them in
     background mode.
   - The change reply shows what moved. For file drags in Finder, test only with a
     temporary folder the test creates: a wrong drop moves the user's files.
5. **Hover.** `hover{ref?, x?, y?}` moves the pointer there and leaves it until the next
   action, because hover controls vanish when the pointer leaves. The reply is the usual
   change reply, so revealed controls come back as `+` lines. The next action may move
   the pointer away; `press` on a revealed control clicks it for real anyway.
   - Background hover (a pid-posted, window-stamped `mouseMoved`, which would not move
     the user's pointer) is untested. Try it with plan 06's transport; keep the real
     pointer otherwise and say so in the docs.
6. **Horizontal scroll.** `scroll{direction: "left" | "right"}` through `wheel2`.
7. **Paste for long text.** On the keyboard path of `type`, text longer than a
   threshold goes through the pasteboard instead of key events: save every item and
   type on the general pasteboard, put the text there, send `cmd+v`, then restore the
   saved items once the target has read it (Orca waits 200 ms and restores only if the
   change count is still its own). The result says `"via":"paste"`.
   - Pick the threshold from measurements: time to type 100, 1,000 and 5,000 characters
     into a web textarea both ways.
   - Mark the temporary item with the `org.nspasteboard.TransientType` and
     `org.nspasteboard.ConcealedType` types ([nspasteboard.org](http://nspasteboard.org)),
     so clipboard managers don't keep the text in their history.
   - Never paste into a secure field (plan 07), and turn it off with `AXLINE_PASTE=0`.
   - Read the field back afterwards with plan 09's text read-back if it is done.
8. **Docs and prompts.** The concepts actions table, the MCP tool description and
   instructions, and the planner prompt, in both languages where they have two. Each
   new field gets one example; keep the `act` description short, since every caller
   pays for it on every request.

## Out of scope

- Long press, Force Touch and pressure.
- Moving and resizing windows (ghost-os's `ghost_window`).
- Separate modifier-down and modifier-up actions.

## Done when

- Fixture tests (plan 04, or a local HTML page in Safari until the fixture exists): a
  drag between two elements, a right click by point that opens the fixture's context
  menu, a cmd-click on a link, `press{ref, ax:"AXIncrement"}` on a stepper, a hover that
  reveals a hidden button, a horizontal scroll, and a 2,000-character paste into a web
  textarea that reads back exactly and leaves the pasteboard as it was.
- The `act` tool description grows by a measured number of characters, stated in the
  pull request, and `bench/run.ts` shows no regression.
- Docs in both languages and the changelogs are updated.
