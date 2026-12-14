# 04. A fixture app and local end-to-end tests

- **Status:** planned
- **Priority:** P1. Plans 05, 06, 07, 09, 10 and 11 check their work with it.
- **Depends on:** nothing
- **Size:** one session

## Why

The helper (`mac/Sources/ocu-mac/main.swift`, about 1,000 lines) has no tests. Its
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

## Current state in ocu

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
   bundle id `dev.ocu.fixture`. It needs:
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
