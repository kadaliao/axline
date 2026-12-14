# 07. Password fields and protected apps

- **Status:** planned
- **Priority:** P1. Small, and it closes risks before more people use axline.
- **Depends on:** 04 (fixture has a secure field)
- **Size:** one session

## Why

axline reads screens and types for a model.

- **Password fields** may be listed today, not dropped. `AXSecureTextField` is not in
  `interactiveRoles`, but AppKit's secure fields usually report the role `AXTextField`
  with the subrole `AXSecureTextField` (agent-desktop checks "role or subrole" for this
  reason), and `collect` looks only at the role. If so, they come out as `TextField`
  lines, and `Node.label` uses `AXValue` when the field has no title or description. What a secure field's `AXValue` returns (empty, bullets or the
  text) hasn't been checked; check it with the fixture first. `type` without a ref
  lands in a focused password field either way: `focusedText` accepts any element whose
  role is `AXTextField`.
- **Nothing refuses** to act on Keychain Access or a password manager. (The login
  window and the Dock are out of reach only as a side effect; see step 3.)
- **`key` sends any shortcut**, including the ones that lock the screen, log out or
  empty the Trash, and `menu{path}` presses the same items in the Apple and Finder
  menus.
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
   and the change replies.
2. **Typing into them** works only with an explicit `ref` to the secure field. `type`
   without a ref refuses when the focused element is secure ("pass the ref of the
   password field"). The reply never repeats the text.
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
   Trash, Apple menu > Force Quit. `menu{path}` must refuse them too. Titles are
   localized, so compare the pressed item's `AXMenuItemCmdChar` and
   `AXMenuItemCmdModifiers` with the blocked list instead of its title, and refuse an
   item in the Apple menu whose shortcut matches. Test with the system language set to
   Chinese.
5. **Quitting.** Keep `cmd+q` allowed, unlike Orca and agent-desktop: agents
   legitimately quit apps, axline has no quit action, and apps with unsaved work ask
   before they quit. Make sure the reply says plainly
   that the observed app quit (today `read` in `mcp.ts` silently follows the next
   frontmost app when the observed one is gone). Add friction like `--force` only if a
   real incident shows it is needed.
6. **Redaction for later traces** (plan 12): a helper that blanks secure values and
   labels from any log line.
7. Tests. In the fixture suite: the secure field's value never appears, typing works
   with a ref and is refused without one, and denied apps are refused. In the core, if
   the key check lives there, or a helper self-test otherwise: every blocked combination,
   with extra modifiers and aliases, is refused, and `cmd+q` is not.

## Done when

- The fixture shows secure fields listed without values, and every refusal above works.
- `key{key:"ctrl+cmd+q"}` and `menu{path:[…, "Lock Screen"]}` (in English and Chinese)
  are refused without locking the screen, and work with `AXLINE_ALLOW_SYSTEM_KEYS=1`.
- `SECURITY.md`, configuration, concepts and README safety text are updated in both
  languages, with changelog entries.
