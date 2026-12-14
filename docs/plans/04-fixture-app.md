# 04. A fixture app and local end-to-end tests

- **Status:** done (f0a2896)
- **Priority:** P1. Plans 05, 06, 07, 09, 10 and 11 check their work with it.
- **Depends on:** nothing
- **Size:** one session

## Why

The helper (`mac/Sources/axline-mac/main.swift`, about 1,000 lines) has no tests. Its
behavior is checked only through bench tasks on real apps, which:

- change with every macOS version and UI language;
- can't tell whether an action took effect, only whether the screen changed;
- need a model, cost money and take minutes.

Work on selection, opening, background input, password fields and menus needs a fast,
deterministic way to check what each action did.

## What agent-desktop does

`tests/fixture-app/*.swift` is a small SwiftUI and AppKit app, built with `swiftc` into
`AgentDeskFixture.app` (`com.agentdesktop.fixture`). Every control writes what happened
to it ("button A pressed", "field = hello", "row 3 selected") to a status label, and the
harness reads that label back through accessibility. A first gate checks that semantic
actions take effect while the fixture never becomes frontmost (`tests/e2e/`,
`safe-semantic.sh`). The suite runs locally, or on a self-hosted Mac with Accessibility
granted.

## Current state in axline

- Plan 03 (done) added `select()` and the `open` action in `main.swift`: `press` on a row or
  file item selects it through its container, `open` uses `AXOpen` or a double click. Its
  checks ran on Finder only, through bench tasks.
- `observe` raises the app and its window (`bringForward`) unless the request says
  `quiet: true`. A suite that wants to see whether an action takes focus has to read with
  `quiet: true`.
- Talking to the helper directly, refs start at `e1`; only `MacDriver` adds 100.
- The helper puts the pointer back about 30 ms after a click, so a look at the pointer
  before and after an action can't tell whether it moved.

## Plan

1. **`tests/fixture/`**: a one-file AppKit app (built with `swiftc`, no Xcode project),
   bundle id `dev.axline.fixture`. It needs:
   - buttons, a checkbox, radio buttons, a pop-up button, a slider;
   - a text field, a secure text field, and a text area;
   - a table and an outline with 200 rows, plus a browser (column view) of fake folders;
   - a tab view;
   - a menu bar menu with shortcuts, and a context menu;
   - a sheet, an alert and a popover;
   - a web view showing a local HTML page with a link, a button and an input.

   Every event is written to a `Text "status: …"` element and appended to a log file
   given by an environment variable.
2. **`tests/e2e/run.ts`** (Bun): builds the helper and the fixture, launches the fixture,
   drives the helper directly over its JSON protocol, and checks the status line or log
   after each action. One test per action and control. The output says which test
   failed, with the helper's reply.
3. **Disturbance checks.** Record the frontmost app and pointer position during each
   action, so plan 06 can assert "this action didn't take focus". The fixture must not be
   frontmost when the action starts, or there is nothing to take.
4. **Documentation.** `CONTRIBUTING.md` (both languages): how to run it, and that the
   terminal needs Accessibility. Point `AGENTS.md` to it.

## Out of scope

Running it in CI; that needs a self-hosted Mac (see plan 02).

## Done when

- `bun tests/e2e/run.ts` builds everything, runs in under a minute, and passes on
  today's helper. Known gaps (for example password fields, plan 07) are marked as
  expected failures, with the plan that fixes each. Whether plan 03 also covered items in
  an `NSBrowser` is for the suite to show.
- Contributing docs in both languages describe it.

## Outcome

Shipped (2026-12-14, macOS 26.7, helper at v0.7.1):

- **`tests/fixture/Fixture.swift`**, one file built with `swiftc` into
  `tests/.build/OcuFixture.app` (`dev.ocu.fixture`). It has everything step 1 lists, plus
  a disabled button and a submenu. The table and the outline have 200 rows each. The
  browser shows fake folders, and the web view shows a local page through
  `loadHTMLString`, with no network. Every event goes to the `status: …` label and to
  `OCU_FIXTURE_LOG`. The password field logs only its length.
- **A test hook on stdin**, never through the UI: `reset` (controls, sheets, alerts,
  popovers, menus, tab, page), `yield` (hand focus to another app), `focus` (set up a
  focused field), and `watch` / `report` for the disturbance checks.
- **`tests/e2e/run.ts`** with the tests in **`cases.ts`**: 51 tests, 70 checks with the
  background checks. Every read is a quiet `observe`, so reading doesn't take focus. Each
  test starts from a reset fixture that is not frontmost, acts once, and waits for the
  event line. A failure prints the helper's reply and the fixture's events. `core`'s
  typecheck covers the suite; `bun test` doesn't run it.
- **Disturbance checks** (step 3). The fixture watches app activations, and samples the
  pointer every 5 ms during the action, because the helper puts it back 30 ms after a
  click. It tells the helper's input from the user's by the event's source pid. A test can
  ask for `background: true` (no focus taken, pointer not moved), which is the check
  plan 06 needs. Every test also checks that a pointer the helper moved went back.
- **Run time** of the last run: 45.2 s, of which 2.0 s was building (35 s on an idle
  machine). Result: 57 passed, 0 failed, 13 expected failures.

Expected failures today:

| Test | Plan | Why |
| --- | --- | --- |
| `observe` (not quiet) in the background | 06 | `bringForward` raises the window |
| `scroll`, `menu`, a menu shortcut, in the background | 06 | `focusTarget` first; scroll also moves the pointer |
| `set_value` on a slider | 06 | writes a string, `set failed`; needs a number or `AXIncrement` |
| password field listed as secure, no value | 07 | listed as `TextField` (its role is `AXTextField`, subrole `AXSecureTextField`), with one U+F79A per typed character as its value |
| `type` without a ref into a focused password field refused | 07 | it types |
| context menu item through `menu{ref, path}` | 10 | the ref is ignored; the menu bar is searched |
| `press` on an `NSBrowser` folder | 03, 06 | **Fixed** (branch `fix/helper-press-fallback`): selected through the list, in the background. Was: the item is an `AXTextField` right in an `AXList` (no `AXGroup`), so `select()` isn't tried; `AXPress` is unsupported, and the fallback `clickAt` goes out without `focusTarget` and leaves the pointer there |
| `press` on a button that runs a modal alert | 09 | **Fixed** (same branch): a timeout counts as delivered, and nothing is posted. Was: `AXPress` returns only when the alert closes, so it times out after 1 s; the helper then clicks the button for real as well (a second delivery) and leaves the pointer there |
| `find_text` for a row that isn't listed | none (bug) | **Fixed** (same branch): an ancestor whose texts don't include the hit is skipped. Was: the context climbs to the table and is cut at 30 texts: the reply for "Row 150" lists Rows 1 to 30 and not Row 150 |
| `key left` on a selected outline group | none | a row selected through accessibility doesn't get keyboard focus, and disclosure triangles aren't listed |
| "pointer put back" after a real click | none (bug) | listed only when it happens: the pointer is restored a fixed 30 ms after the click is posted, and in 3 of 21 such actions over three full runs the pointer stayed at the click (0 of 24 run alone). Still open: 0 of 40 `click_at`s in a loop left it there, so no fixture test can show a fix yet |

What today's helper does to focus and the pointer, for plan 06 step 1:

- **In the background**, without moving the pointer: `press` on buttons, checkboxes,
  radio buttons, tabs, pop-up buttons and their items, table and outline rows (`select`),
  sheet and popover buttons; `set_value` on a text field; `type` through accessibility,
  into a text field (with or without a ref) and a text area.
- **Takes focus:** `observe` without `quiet`, `key`, `menu`, `open_app`, `type` into the
  password field or a web input (both fall back to the keyboard).
- **Takes focus and moves the pointer, then puts it back:** `open` (double click),
  `scroll`, `click_at`, `press` in web content.
- **Moves the pointer and leaves it there:** the `press` fallback click (see the table).
  Fixed since: that click now raises the app, puts the pointer back, says `"via":"click"`,
  and is refused, with nothing posted, when another window covers the element (test
  "press: refused when another window covers the element", with a floating window the
  fixture puts over a label through the hook's `cover` command).

Changed or left out:

- When the fixture is in the background, it keeps its window ordered above the other
  apps' windows, and the runner stops if another app's window covers it. Before that, a
  fallback click from `press` on a browser item landed where the user's window was.
- The runner waits until the keyboard and mouse have been idle for 3 s before each test,
  and flags tests the user's input overlapped, so typed text and `return` can't land in
  an app the user switched to.
- `reset` replaces the `NSBrowser`. After the fallback click reached it while the fixture
  was inactive, it took every later click for one on the first item. It also moves the
  pointer to an empty spot when the pointer is over the fixture, so "put back" can't be
  confused with "never moved".
- The first read of a new web view lists no web content, so web tests wait up to 3 s for
  it.
- An `NSPopover`'s controls are listed and work, so plan 10 only has to name popovers and
  list them first.
- Not tested: `open_url` (it opens the user's default browser) and a second window (plan
  10 adds window targeting). The checks read the event log; the status line is read once,
  to show it is listed.
- No helper changes. The bugs above are left to the plans named, so as not to collide
  with work on `main.swift` in other plans.
