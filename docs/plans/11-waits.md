# 11. Waiting for a condition

- **Status:** in progress
- **Priority:** P2
- **Depends on:** (04) for the fixture test; the rest needs nothing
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
