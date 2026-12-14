# 11. Waiting for a condition

- **Status:** in progress
- **Priority:** P2
- **Depends on:** (04) for the fixture test, now done; the rest needs nothing
- **Size:** one session (short)

## Why

ocu waits for the screen to settle after each action, for at most 3 s
(`waits.max` in `core/src/screen.ts`). Downloads, exports, builds, slow page loads and
"Installing…" sheets take longer. Callers then poll with `observe` and spend a turn and
a full screen each time, or give up early.

## What agent-desktop does

- **`wait` with predicates** (`commands/wait.mdx`): a duration; an element `exists`,
  `enabled`, `visible`, `actionable` or has a given `value`; a window; a text, with a
  count; a menu open or closed; a notification; or an event (`window-opened`,
  `window-closed`, `app-launched`, `app-terminated`, `focus-changed`,
  `surface-appeared`, `surface-dismissed`). It polls about every 100 ms, with a 30 s
  default timeout.
- **Post-action waits:** `--wait-for SEL` / `--wait-for-gone SEL` on actions, where a
  selector is `role:text`.
- A wait that times out keeps the action's own delivery result, so the action never
  looks safe to retry.

## Current state

- `settle` in `core/src/screen.ts` re-reads every 50 ms until the screen stops changing,
  for at most `waits.max` (3 s). Its first read may raise the window and draw the glow;
  the reads after it pass `quiet`.
- The MCP server's `read` in `core/src/mcp.ts` follows whatever is in front when the
  observed app is not running (after cmd+q). A wait can't use it as it is: it must keep
  reading the named app while that app is still starting.
- The token matching is `norm` and `has` in `core/src/agent.ts`. The finish check
  (`confirmed`) looks only at "content", which leaves out controls and fields
  (`NO_PROOF`): text there proves nothing about a goal. A wait is not a proof, and a
  button or a field coming up ("Done", "Continue") is a common thing to wait for.
- `runSteps` in `screen.ts` stops a batch only at an `error`.

## Plan

1. **A `wait` action**, usable alone or as a step in a batch:
   - `wait{text?, gone?, ref?, state?, timeout?}`;
   - `text`: wait until it appears in the window title or in any element's label or
     value (the same token matching, `norm` and `has`, as the agent's local finish check
     in `agent.ts`, but over every element). With `gone: true`, wait until it
     disappears;
   - `ref` + `state` (`enabled`, `checked`, `selected`): wait for that element's state;
   - timeout defaults to 30 s, maximum 120 s. Poll with quiet reads, backing off from
     100 ms to 500 ms;
   - the reply is the normal change reply, plus `waited_ms` and `met: true|false`.
2. **Built-in agent.** The planner prompt gets the action, with an example ("after
   clicking Export, wait for 'Export complete'"), and `waits` that time out tell the
   planner instead of failing the run.
3. **Tests** in `screen.test.ts` with fake observations (appearing text, disappearing
   text, timeout), and one fixture test once the fixture app of plan 04 exists.
4. **Docs:** the concepts actions table, MCP and the planner prompt, in both languages.

## Done when

- A bench task with a slow step (for example, Safari loading a large page, or a sheet
  that stays up a few seconds) passes with one `wait` instead of repeated observes.
- The unit tests cover the cases above.

## Outcome (so far)

Shipped on branch `plan-11-waits`, not yet released; the plan stays `in progress` until
the bench run under "Remaining" is done.

**The action.** `wait{text?, gone?, ref?, state?, timeout?}`, in `core/src/screen.ts`
(`holds`, `waitFor`, `runWait`), used by the MCP server and the built-in agent.

- `text`: in the window title or in any element's label or value, matched with `norm`
  and `has`, which moved from `agent.ts` to `screen.ts` unchanged. Controls and fields
  count (see "Current state"). `ref`: the element is listed; with `state`, it is
  `enabled` (not `[disabled]`), `checked` or `selected`. Text and ref together must both
  hold. `gone: true` waits for the opposite of the whole condition.
- `timeout` is in seconds (default 30, at most 120; anything else is cut to that range,
  and a value that isn't a number gets the default). Seconds, because callers write 60
  for a minute and 60 ms would always time out.
- Polls are quiet reads, all of them, first one included: 100 ms, then 1.5 times longer
  each time up to 500 ms (`waits.waitPoll`, `waits.waitPollMax`).
- A read that fails (app not running, no window yet) counts as "not yet". An app that is
  not running counts as `gone`. The errors the helper says retrying won't fix (locked
  screen, missing permission) end the wait at once. A `ref` that isn't on the caller's
  latest screen is refused at once with `unknown ref`, like any action's.
- MCP reply: the normal change reply, with `met` and `waited_ms` in the result. A wait
  as the last step replies with its own last read: settling again would raise the window.
  After waits alone, an unchanged screen reads `did not change while waiting.` instead
  of "the action probably had no effect". Not met adds a note that the steps before it
  did run, so they aren't redone. `runSteps` stops a batch at an unmet wait.
- Built-in agent: a refless `wait` may follow a screen change (it is in `REFLESS`); a
  wait with a ref follows the `kept()` rule. A met wait lets the batch go on; its reads
  are added to `seen`, so the text it waited for can't serve as `done{expect}` (the
  finish check was not changed). A wait that is not met ends the batch, tells the
  planner (`-> not met in time ... (waited 30 s)`) and the run carries on from the wait's
  last read. Waits are recorded in the action cache and replayed.

**Taken from Orca's `computer wait`** where the plan left a choice open: matching any
element line, not only content; only reading, never raising a window; keeping on while
the app or window does not exist yet; telling callers not to sleep between actions
(the server instructions say "Don't poll with observe or sleep"). Not taken: its 10 s
default (the plan's 30 s stays), `--window-title` for other windows of the app (ocu reads
one window; the title of the focused one is matched), and failing with an error on
timeout (here it is `met: false`, so the steps before it don't look safe to retry).

**Prompt cost**, in characters added: `act` description +155 (and +14 in the `then`
description), server instructions +126, planner prompt +301.

**Tests.** `screen.test.ts`: text appears, `gone`, element state (enabled, checked,
selected, ref gone), timeout and default and maximum, back-off, the app or window
missing at first, errors that stop the wait, refused waits, the reply text, and a wait
inside an MCP batch (met, and not met stopping the batch). `agent.test.ts`: a wait past
the settle maximum with quiet reads, a met wait not counting as proof, a timed-out wait
telling the planner without failing the run, waiting for a button to be enabled and
pressing it in the same batch, an unknown ref, and a recorded wait being replayed.

**Fixture tests** (`tests/e2e/cases.ts`, the `wait:` cases; plan 04 merged into this
branch). The fixture got a "Start Export" button: it shows "Exporting…", and 2 s later
"Export done" and enables a "Continue" button that was disabled until then. All are
plain push buttons that `AXPress` reaches, so no fallback click is ever sent; `reset`
cancels an export that is still running.

- The waits run the core's code, not a copy: `t.core()` in `tests/e2e/run.ts` loads
  `core/src/driver.ts` and starts a `MacDriver` of its own (a second helper process, the
  same binary, overlay off), and the cases call `runWait` from `core/src/screen.ts` with
  `() => driver.observe("dev.ocu.fixture", { quiet: true })` as the read, as MCP does.
  `screen.ts` is imported after `t.core()`, so `driver.ts` loads with the runner's helper
  binary. The press that starts the export is setup through the runner's own helper;
  `t.during()` watches only the wait.
- Cases: `wait{text}`, `wait{text, gone}`, `wait{ref, state:"enabled"}` (after checking
  Continue is listed as disabled) and a 0.5 s timeout with nothing started. Each checks
  the wait's last read, and the three met ones check that "export finished" reached the
  event log after the wait began. All four are `background: true`: no read took focus
  or moved the pointer.
- Run alone (`bun tests/e2e/run.ts wait:`), 2026-12-14: 8 checks, 8 passed, 26.9 s with
  10.2 s building; the met waits took 2.5 to 2.6 s each, the timeout 0.57 s.
- The full suite, run once: 77 checks, 62 passed, 2 failed, 13 expected failures, 58.7 s.
  The wait cases passed again. The two failures were tests that the user's input
  overlapped: `type: the focused text field, no ref` (the pointer moved during a
  147 ms accessibility action) and `key: return submits a text field` (87 user input
  events during the test; the fixture never got the return). Neither touches the new
  controls, and both passed in plan 04's runs; but the return may have reached another
  app, so the suite was not run again. Run it once more on an idle Mac to confirm.

**Remaining:**

1. Run the bench task `finder-wait-file` (`core/bench/tasks.ts`, marked not yet run). It
   drives the real Finder and spends model credits, so it needs the user's go-ahead: a
   file appears in a Finder folder about 6.5 s into the task, and the goal is to open it
   once it is there. Run it with `bun bench/run.ts smoke finder-wait-file` on this branch
   and on `master` the same day, two runs or more each, and record pass rate, planner
   calls and time here. Done when it passes with one `wait` instead of repeated
   observes. Check that `.txt` opens in TextEdit on the bench Mac (the verify step asks
   TextEdit).

Then set the status to `done (<version or commit>)` and update both roadmap rows.
