# 07. Password fields and protected apps

- **Status:** done (dd6929e)
- **Priority:** P1. Small, and it closes risks before more people use axline.
- **Depends on:** 04 (fixture has a secure field)
- **Size:** one session

## Why

axline reads screens and types for a model.

- **Password fields are listed with their length.** Checked on the fixture's
  `NSSecureTextField` (macOS 26.7): it reports the role `AXTextField` with the subrole
  `AXSecureTextField` (agent-desktop checks "role or subrole" for this reason), and
  `collect` looks only at the role, so it comes out as a `TextField` line. With 5
  characters typed, its `AXValue` is 5 × U+F79A (a private-use masking character), and
  `item` lists that as the field's value: the length leaks, and `find_text` for that
  character finds the field. `Node.label` would use the same value when the field has no
  title or description. Two more paths read it: `innerText` reads `AXValue` of any
  `AXTextField` inside a row to label the row, and `findText` reads `AXValue` of every
  element. `AXSelectedText` on the field answers success and changes nothing, so typing
  into it already goes by the keyboard.
- **`type` without a ref lands in a focused password field**: `focusedText` accepts any
  element whose role is `AXTextField`, and when no text element has focus the text goes
  by the keyboard to whatever has it, a field whose role is `AXSecureTextField`
  included.
- **Nothing refuses** to act on Keychain Access or a password manager. (The login
  window and the Dock are out of reach only as a side effect; see step 3.)
- **`key` sends any shortcut**, including the ones that lock the screen, log out or
  empty the Trash, and `menu{path}` presses the same items in the Apple and Finder
  menus. So does `press{ref}` on a `MenuItem` of an open menu (observe lists them), and
  `click_at` at its position.
- **The Apple menu also holds hidden alternates** that act without asking. Read from
  the fixture's Apple menu (its items come from the system, in the system language):
  "Restart" and "Shut Down" (modifiers 10: option, no command key, no shortcut) next to
  "Restart…" and "Shut Down…", "Force Quit <app>" (shift+option+cmd+escape, quits the
  front app at once) and "Log Out <user>" (option+shift+cmd+q). `pressMenu` matches
  titles exactly first, so `menu{path:["Apple","Shut Down"]}` reaches the alternate.
- `SECURITY.md` promises that axline doesn't read or send more than it should. These are
  the places where that is easiest to break.

## What agent-desktop does

- **Secure fields:** a field with role or subrole `AXSecureTextField` never has its
  `AXValue` read. It is listed with the state `secure`. Writing into it is allowed, but
  the value is never echoed back, and verification reports `secure_field` instead of
  comparing values (`tree/properties/node_attribute_names.rs`, `actions/post_state.rs`).
- **Protected processes:** `loginwindow`, `windowserver`, `dock`, `launchd` and `finder`
  can't be closed by `close-app` (`system/app/app_ops.rs`). The list is hardcoded.
- **Traces** replace `text`, `value`, `name`, `title`, `url`, `label`, `description` and
  `password` with `{"redacted":true}`.
- Quitting key combinations need `--force`.

## What Orca does

[Orca](https://github.com/stablyai/orca)'s `orca computer` (MIT), from its agent guide
([`src/cli/skills/guides/orca-computer-use.md`](https://github.com/stablyai/orca/blob/main/src/cli/skills/guides/orca-computer-use.md))
and `src/main/computer/action-contracts/computer-blocked-key-combos.ts` (whose comment
says the design was ported from agent-desktop's per-platform `blocked_combo` lists,
Apache-2.0), read on 2026-12-14:

- **Blocked shortcuts.** `hotkey` and `press-key` refuse, on macOS: `ctrl+cmd+q` (lock
  the screen), `shift+cmd+q` (log out), `option+cmd+esc` (the Force Quit window),
  `shift+cmd+delete` (empty the Trash) and `cmd+q` (quit the app).
  - Extra modifiers still match: `cmd+option+shift+q` logs out too, so it is refused.
  - Control and format characters are stripped from the key name first, so invisible
    padding can't hide a blocked combination.
  - The error, `system_shortcut_blocked`, says what the shortcut would do. The guide
    tells agents to reach the goal another way (the window's close button, a menu
    item), and to pass `--allow-system-shortcut` only when the user asked for that exact
    shortcut.
- **Blocked apps.** `app_blocked` means the target is intentionally off limits; the
  guide says to stop. Which apps are on the list was not checked for this plan.
- **Secrets on the command line.** `--text-stdin` and `--value-stdin` keep typed secrets
  out of shell history. This matters for plan 13's shell commands, not for MCP.
- **The guide sets limits:** don't push, submit forms, send messages, buy, delete data,
  change account settings or expose secrets unless the user asked for that action, and
  read only what the user asked for in apps with sensitive content.

## Plan

1. **List secure fields** as `e… SecureTextField "Password"`, never with a value. Detect
   them by role or subrole (`Node` already reads `kAXSubroleAttribute`). Make sure no
   path reads their value: `observe` (`item` and `Node.label`), `find_text`, `innerText`
   and the change replies. `Node` reads the value in the same round trip as the role, so
   it is dropped there, before anything uses it. In the core, `SecureTextField` joins the
   roles whose text is no proof for the agent's finish check (its label would otherwise
   count as content, where `TextField` did not).
2. **Typing into them** works only with an explicit `ref` to the secure field. `type`
   without a ref refuses when the focused element is secure ("pass the ref of the
   password field"), also on the keyboard path. With a ref, skip `insertText`: it reads
   the value to compare, and the fixture's field ignores `AXSelectedText` anyway. The
   reply never repeats the text.
3. **Protected apps.** `loginwindow` and `WindowServer` are already out of reach:
   `runningApp` and `frontmostApp` in `main.swift` only consider apps whose activation
   policy is `.regular`. On the maintainer's Mac (macOS 26.7) `loginwindow`, the Dock,
   Control Center and SystemUIServer report `.accessory`, and WindowServer isn't in
   `NSWorkspace.runningApplications` at all. The caller gets "app not running", which is
   safe but misleading. Give it an honest message instead ("loginwindow is a system
   process; axline doesn't drive it"), and add a test so a later change to the filter
   can't open it up. axline has no quit action, so agent-desktop's close-app list has
   nothing to protect here. Add a user list, `AXLINE_DENY_APPS` (names or bundle ids),
   refused entirely, for password managers and banking apps, with the error code
   `app_denied` once plan 09's codes exist. Suggest it in the README safety section.
   "Entirely" means every way in: `observe`, `open_app` and `open_url` (checked before
   launching), input when no app was observed (it goes to the frontmost app), and
   `click_at` or `scroll` at a point where a denied app's window is.

   All of these checks go in the helper: it serves the CLI agent, the MCP server and any
   other client of its protocol, so a check in the core alone could be bypassed.
4. **System shortcuts.** Refuse these in `key`, before anything is sent:
   - `ctrl+cmd+q` (lock screen). axline refuses every action while the screen is locked
     (`screenLockedCached` in `act`, `screenLocked` in `observe`), so an agent that locks
     the screen ends its own session and leaves the user to unlock.
   - `shift+cmd+q` and `option+shift+cmd+q` (log out, with and without the
     confirmation). Logging out closes every app, the agent's host included.
   - `option+cmd+escape` (Force Quit window): a system window axline can't usefully drive,
     and one step from killing an app without saving.
   - `shift+cmd+delete` and `option+shift+cmd+delete` (empty the Trash, the second
     without asking). It can't be undone.

   Matching follows Orca: modifiers as a set, extra modifiers still match, aliases
   (`command`, `option`, `alt`, `control`) resolved first. Today `key` silently ignores
   modifiers it doesn't know (`default: break` in the parser), so `fn+cmd+ctrl+q` would
   send `cmd+ctrl+q`; refuse unknown modifier names instead.

   The error says what the shortcut would do and what to do instead. The override is a
   user setting, `AXLINE_ALLOW_SYSTEM_KEYS=1`, not a field on `act`: under MCP no one asks
   the user before a call, so a field the model can set is no consent. Orca's per-call
   flag relies on its guide telling agents to ask first.

   The same items are in menus: Apple menu > Lock Screen and Log Out, Finder > Empty
   Trash, Apple menu > Force Quit. `menu{path}` must refuse them too, and so must
   `press{ref}` on such a `MenuItem` and `click_at` on one. Titles are localized, so
   compare the pressed item's `AXMenuItemCmdChar`, `AXMenuItemCmdVirtualKey`,
   `AXMenuItemCmdGlyph` and `AXMenuItemCmdModifiers` with the blocked list instead of its
   title (Force Quit reports char `⎋`, virtual key 53, glyph 27), in any menu: an item
   with one of these shortcuts is the system's, or shadowed by it. In the Apple menu,
   also refuse every item after Force Quit (Sleep, Restart, Shut Down and their
   alternates, Lock Screen, Log Out): the alternates have no shortcut to compare, and
   restart or shut down without asking. That is position, not title, so it holds in any
   language.

   The Apple menu follows the system language, not the app's: a fixture copy that
   declares `zh-Hans`, launched with `-AppleLanguages (zh-Hans)`, got a Chinese app menu
   and an English Apple menu. Testing the real Apple menu in Chinese would mean changing
   the system language. Instead the fixture gets its own items with these shortcuts, one
   with a Chinese title: pressing those is harmless, so they also prove the override.
5. **Quitting.** Keep `cmd+q` allowed, unlike Orca and agent-desktop: agents
   legitimately quit apps, axline has no quit action, and apps with unsaved work ask
   before they quit. Make sure the reply says plainly
   that the observed app quit (today `read` in `mcp.ts` silently follows the next
   frontmost app when the observed one is gone). Add friction like `--force` only if a
   real incident shows it is needed.
6. **Redaction for later traces** (plan 12): a helper that blanks secure values and
   labels from any log line. The helper never sends a secure value, so what is left is
   the text a step types into a password field: the agent's log lines and step log
   carry the step, and the action cache would write it to disk. Blank it there, and
   don't cache a run that typed into a password field.
7. Tests. In the fixture suite: the secure field's value never appears, typing works
   with a ref and is refused without one, and denied apps are refused. In the core, if
   the key check lives there, or a helper self-test otherwise: every blocked combination,
   with extra modifiers and aliases, is refused, and `cmd+q` is not. Never send a
   lock-screen, log-out or empty-Trash shortcut to the system to test this: check the
   decision first through a helper command that only decides, and prove the allowed
   path with harmless stand-ins (the fixture's own items, a fixture shortcut added to
   the list for the test).

## Done when

- The fixture shows secure fields listed without values, and every refusal above works.
- `key{key:"ctrl+cmd+q"}` and `menu{path:[…, "Lock Screen"]}` are refused without
  locking the screen (the fixture's Chinese-titled item with that shortcut too), and the
  decision allows them with `AXLINE_ALLOW_SYSTEM_KEYS=1`.
- `SECURITY.md`, configuration, concepts and README safety text are updated in both
  languages, with changelog entries.

## Outcome

Everything lives in the helper (`mac/Sources/axline-mac/main.swift`), which serves the
CLI agent, the MCP server and any other client of its protocol: a check only in the
core could be bypassed. The core adds what only it can see: the prompts, the quit line,
and the agent's logs and cache.

- **Password fields.** Role or subrole `AXSecureTextField`, listed as `SecureTextField`
  with `[filled]` when they hold text (without it, typing into one changed nothing on the
  list and the change reply said "did not change: don't repeat it"). The value is read
  in the same call as the role and dropped in `Node`; `innerText` and `findText` skip it.
  `type` without a ref is refused while one has focus, also right before the keyboard
  path; with a ref it goes by the keyboard only, and is refused if the field didn't take
  focus (the password would land in the field next to it). `SecureTextField` joined the
  agent's `NO_PROOF` roles, where the field was as a `TextField` before.
- **Apps.** `AXLINE_DENY_APPS` and the `loginwindow` / `WindowServer` list, checked in
  `observe`, `screenshot`, `open_app` and `open_url` (before launching), on input with no
  app observed, and for `click_at` and `scroll` at the point's app. An app without a
  Dock icon gets "runs only in the background" instead of "app not running". No error
  code yet: plan 09 hasn't happened.
- **Shortcuts and menus.** As planned, plus `press{ref}` on an open menu's item,
  `click_at` on one, and the Apple menu's items after Force Quit (Sleep, Restart, Shut
  Down and their no-confirmation alternates, Lock Screen, Log Out), which have no
  shortcut to compare. `check_shortcut` returns the decision without acting; the suite
  asks it before sending any refused combination.
- **Quitting.** `cmd+q` stays allowed; MCP replies start with `<app> quit: it is no
  longer running` when the caller's app went (`readFollowing`, `quitLine`).
- **Redaction.** `redactStep` blanks what a step types into a password field; the agent
  uses it for its log, step log and history, and doesn't cache such a run (the cache
  would have kept a templated copy of the password).
- **Prompts.** +245 characters in the MCP instructions, +27 in the `act` description,
  +240 in the planner prompt: the same two sentences (password fields; `refused:`).

**End-to-end run** (2026-12-14, macOS 26.7): `91 checks: 84 passed, 0 failed, 7 expected
failures`, with the two password cases that were expected failures now passing. The first
runs found two things the unit tests could not:

- `click_at` on an open menu's item was not refused. It raised the window first
  (`focusTarget`), which closed the menu, so the check found no menu item and the click
  landed on the window underneath. The item at the point is now judged before anything
  is raised, and the window isn't raised for a click on an open menu.
- The fixture's stand-in for Lock Screen (a Chinese-titled item with `ctrl+cmd+q`) was
  refused when its case ran alone and pressed when it ran after the Apple menu case:
  once the Apple menu has been read, an app's item that copies one of its shortcuts
  reports no `AXMenuItemCmdChar` (the system's Lock Screen keeps it). Such an item runs
  the app's own action, not the system's, so nothing dangerous got through; the stand-in
  now copies Finder's shortcut instead (`option+shift+cmd+delete`, still titled in
  Chinese). Because the Apple menu check finds Force Quit by its shortcut, it now refuses
  every Apple menu item when that shortcut can't be read (not exercised by the suite:
  the real Apple menu always reported it).

Not done: the real Apple menu in Chinese (it follows the system language, which wasn't
changed; the fixture's Chinese-titled stand-in covers title independence). `key` is
not refused while a password field has focus, so single-key presses can still type into
one. Built-in denial of Keychain Access and Passwords: left to the user's list, as
planned.
