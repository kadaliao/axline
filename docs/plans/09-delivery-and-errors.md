# 09. Per-action results and error codes

- **Status:** planned
- **Priority:** P2
- **Depends on:** 04 (fixture), 03 (the press chain)
- **Size:** two sessions: codes and read-backs (steps 1 to 3) first, then the checks
  before sending (step 4) and the rest

## Why

axline's change replies tell the caller whether the screen changed, which covered every
task in the comparison. Some things they can't tell:

- **A no-op versus a change.** Pressing a checkbox that was already on looks the same as
  a press that failed.
- **Whether the app took a value.** A field can show new text that the app hasn't
  committed. A slider can refuse an out-of-range value.
- **Whether a retry is safe.** A timeout on an unresponsive app may still deliver the
  action later. Retrying it blindly can do it twice.

Errors are free-form strings (`"unknown ref"`, `"press failed"`, `"set failed"`).
Programmatic clients, tests and the built-in agent have to match text.

## What agent-desktop does

- **Delivery** is one of `not_delivered`, `delivery_uncertain`, `delivered_unverified`,
  `delivered_verified` or `unknown`. Retry advice follows from it: `not_delivered` →
  `safe`, `unknown` → `unknown`, the rest → `unsafe`
  (`core/src/actions/delivery_semantics.rs`).
- **Postconditions** are read back after set-value, clear, type, check, uncheck, toggle,
  expand and collapse (`core/src/actions/post_action.rs`). It polls every 50 ms, up to
  400 ms.
  - A match gives `delivered_verified`, with `application_commit: not_verified`.
  - A mismatch gives `ACTION_FAILED`.
  - No evidence either way gives `delivered_unverified`, with a reason.
- **AX results are classified** (`actions/ax_mutation.rs`):
  - `APIDisabled` → permission denied;
  - `InvalidUIElement` → stale ref, not delivered;
  - `CannotComplete` → app unresponsive, uncertain;
  - `ActionUnsupported` → try the next step;
  - ambiguous results → settled by comparing state before and after (`activation_effect.rs`).
- **Idempotent `check` / `uncheck`** (`actions/toggle_state.rs`). Already in the
  requested state means `not_delivered`. Otherwise it writes `AXValue` if settable,
  settles for up to 600 ms, falls back to a press, and checks again.
- **Error codes** are a fixed set: `STALE_REF`, `AMBIGUOUS_TARGET`, `APP_UNRESPONSIVE`,
  `POLICY_DENIED`, `TIMEOUT`, `PERM_DENIED`… Each comes with `disposition.retry`.
- **AX timeout slicing.** Each call gets its own messaging timeout: min(remaining,
  250 ms) for reads, at least 250 ms for writes (`tree/properties/ax_ipc.rs`).

## What Orca does

[Orca](https://github.com/stablyai/orca)'s `orca computer` (MIT), from its agent guide
([`src/cli/skills/guides/orca-computer-use.md`](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orca-computer-use.md))
and `native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/`, read on 2026-12-14:

- **Verification is separate from whether the call succeeded.** Each action result
  carries one of:
  - `verified`: the changed value was read back;
  - `unverified (accessibility action unasserted)`: the call succeeded and nothing was
    checked;
  - `unverified (suspected noop)`: the call succeeded, but the window's tree and the
    app's windows were unchanged about a second later. The guide says not to repeat the
    same click, and to retry once by coordinates if the effect would show in the window;
  - `unverified (text mismatch)`: typed or pasted text was read back and the field
    doesn't hold what it should. Don't type it again blindly, or it may land twice;
  - `unverified (scroll direction mismatch)`: the scroll bar moved the other way (some
    views invert page scrolling), with `action.scrollPosition` before and after;
  - `unverified (synthetic input)`: input went out as events and can't be checked.

  The guide's rule: never report an unverified action as success, and say the effect is
  unproven when it could have sent, submitted, bought or deleted something.
- **Text read-back** (`TextInsertionReadback.swift`). Before typing or pasting, Orca
  predicts what the field should hold: its value with the selected range (in UTF-16
  offsets) replaced by the text. It gives up on a prediction when the text has control
  characters (Return or Tab may submit or move focus), when the field isn't empty and
  reports no selection, or when the result would equal the current value. Afterwards it
  reads the field until it matches; every change restarts a 0.5 s quiet window, up to
  2 s in all, and running out of the cap is "undetermined", not "mismatch", so the agent
  isn't invited to type the rest twice. Chromium stores typed trailing spaces as no-break
  spaces, so those compare equal.
- **Toggle read-back** (`ToggleClickReadback.swift`). AXPress answers success whether or
  not a checkbox, switch, radio button or disclosure triangle changed, so the value is
  read before and after. A selected radio button is not checked, since pressing it again
  changes nothing.
- **Scroll read-back** (`ScrollDelivery.swift`). Scrolling through `AXScroll*ByPage`
  reads the scroll bar's `AXValue` before and after. Some AppKit views invert those
  actions; Orca then undoes the step and uses the opposite action.
- **Refusing before sending** (`ElementActionability.swift`, plus the action code):
  - a disabled element (`AXEnabled` false) gets `element_not_enabled` after a short wait
    for it to enable; an element that doesn't publish `AXEnabled` counts as enabled;
  - a pointer click first checks that the element is in view inside its window and
    every enclosing scroll area, scrolling it there once (`AXScrollToVisible`) and
    waiting for the frame to stop moving; then it asks the app what element is at the
    centre and at the middle of each quadrant, and refuses with `element_not_clickable`
    (covered) when something else is on top at all five points. An app-modal window on
    top counts as covering; another of the app's windows doesn't, because background
    input is stamped with the target window.
  - The policy is written against a small protocol of accessibility reads; its comment
    says this is so it can run on a fake tree in tests. The Swift tests in
    `native/computer-use-macos/Tests/` that run on Orca's hosted `macos-15` CI job
    (`.github/workflows/computer-macos-native.yml`) cover scroll delivery, toggle
    read-back (whose policy is written the same way), key maps, window visibility and
    Stage Manager; no test for `ElementActionability` itself was found.
- **Error codes with a next step**, each one line in the guide: `app_not_found`,
  `app_blocked`, `system_shortcut_blocked`, `window_not_found` / `window_stale`,
  `background_unavailable` (nothing was sent), `window_not_focused`,
  `element_not_found` (stale index), `element_not_clickable`, `element_not_enabled`,
  `unsupported_capability`, `action_not_supported` (use one of the element's listed
  actions), `value_not_settable`, `invalid_argument`, `action_timeout` (inspect before
  retrying), `wait_timeout`, `verification_failed`, `screenshot_failed`,
  `accessibility_error`.

## Current state in axline

- `act` replies are `{ok?, error?, target?, via?, note?}`.
- `insertText` already checks that the value changed (not that it changed to the
  expected text). `type` through the keyboard (`via: "keyboard"`, used for web fields,
  text with line breaks in one-line fields, and when insertion fails) reads nothing back.
- `set_value` writes `AXValue` and reports `ok` whenever the write call succeeds; it
  doesn't read the value back.
- `scroll` posts wheel events and reads nothing back.
- `press` sends `AXPress` (or a real click) to a disabled element too. The list shows
  `[disabled]`, but `act` doesn't check `AXEnabled` before acting.
- Real clicks (`realClick`, `click_at`) go to the element's centre without checking what
  is on top there.
- axline's change replies already cover Orca's "suspected noop": `settle` in `screen.ts`
  waits out a quiet time (600 ms, 1.2 s in browsers) and `describe` says "did not
  change: the action probably had no effect. Don't repeat it". The head line includes
  the app's other windows, so a new window counts as a change.
- One global `AXUIElementSetMessagingTimeout(systemWide, 1.0)`.

## Plan

1. **Error codes.** Add `code` to helper errors: `unknown_ref`, `app_not_running`,
   `no_permission`, `screen_locked`, `app_unresponsive`, `not_supported`, `failed`,
   `bad_args`, `timeout`, plus `retry: "safe" | "unsafe"`. Later plans add
   `not_enabled` and `covered` (step 4), `blocked` and `app_denied` (plan 07) and
   `needs_foreground` (plan 06).
   - Keep the human text: models read it. Like Orca's list, every code's text ends with
     the next step ("use a ref from the latest reply", "ask the user to unlock the Mac;
     retrying won't help"), so a caller never has to look a code up.
   - The MCP reply shows the code next to the text.
   - The built-in agent (`agent.ts`) and `mcp.ts` switch on codes instead of strings.
2. **Classify AX results** as above, in one function used by every write.
3. **Read back postconditions** for `set_value`, `type` with a ref, checkboxes and pop-up
   buttons. Add `delivery: "verified" | "unverified" | "noop"` to the result only when
   it isn't the plain case, to keep replies short.
   - **Typed text:** predict and read back as Orca does, including after keyboard typing.
     A mismatch gives `delivery: "unverified", why: "text mismatch"` and the human text
     "check the field before typing again"; running out of time is not a mismatch.
   - **Toggles:** read a checkbox's, radio button's or disclosure triangle's value
     before and after `press`, so a press that changed nothing says so even when the
     change reply can't tell (an unchanged screen after a press on an already-checked
     box looks the same as a failed press).
   - **Scroll:** read the scroll bar's value before and after. Say when it didn't move
     (at the end, or the view ignored the wheel) and when it moved the wrong way.
   - **Real clicks** say `via: "click"` as today, and the change reply is their only
     check. Don't add Orca's "unverified (synthetic input)" to them: it would be on most
     web actions and say nothing the change reply doesn't.
4. **Check before sending.**
   - Refuse `press`, `open` and real clicks on an element whose `AXEnabled` is false
     (`not_enabled`), after a short wait for it to enable. Pick the wait from how long a
     fixture button takes to enable after the step before; Orca's budget wasn't checked.
   - Before a real click, ask the app what is at the click point
     (`AXUIElementCopyElementAtPosition` on the application element). Refuse with
     `covered`, naming what is on top, when it isn't the target or inside it at the
     centre and at the quadrant points, as Orca does.
   - Write both checks against a small protocol of accessibility reads so `swift test`
     can run them on a fake tree without Accessibility permission, the way Orca tests
     its scroll and toggle read-backs. The helper has no test target yet:
     `mac/Package.swift` has one executable target with everything in `main.swift`, so
     the checks go into a small library target that both the helper and the tests
     use. Plan 02's CI can then run `swift test`.
5. **Checkbox state.** Add `press{ref, state: true|false}`. It is idempotent: it returns
   `noop` when already in that state, and otherwise sets and verifies. This adds no new
   action name.
6. **Timeouts.** Shorter per-call AX timeouts for reads during `settle`, and longer ones
   for writes. Measure with `bench/perf.ts` that observe doesn't get slower.
7. **Docs.** Concepts (results and codes), MCP, and an "Errors in replies" table in
   troubleshooting with the codes, in both languages.

## Out of scope

agent-desktop's private-API element tokens (`_AXUIElementRemoteTokenCreate`). axline keeps
refs alive inside one helper process and doesn't need them.

## Done when

- Fixture tests cover each code and each delivery value, and `swift test` covers the
  checks of step 4 on a fake tree.
- `agent.test.ts` uses codes.
- The vs-benchmark and `bench/run.ts` show no regression in pass rate, time or reply
  size.
