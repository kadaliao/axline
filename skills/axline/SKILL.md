---
name: axline
description: See and operate macOS apps (Calculator, Finder, Notes, Mail, System Settings, a browser window) through their accessibility tree with axline. Use when a task needs an app's window on this Mac that no shell command, file or API reaches.
---

# axline

axline shows a Mac app's window as short text lines, one per element, each with a ref to
act on, and sends clicks and keys to those elements.

Use it for work that happens in an app's window. Don't use it for what the shell already
does: reading files, running programs, git.

## Steps

1. Find the binary. Use the first that exists:
   - `axline` on `PATH` (`command -v axline`);
   - `~/.local/share/axline/axline` (the release installer);
   - `/opt/homebrew/opt/axline/bin/axline`, or `/usr/local/opt/axline/bin/axline` on an
     Intel Mac (Homebrew).

   Don't run `ocu`: that name may belong to another program.
2. Run `<binary> guide` and follow what it prints. The guide comes from the installed
   version, so it wins over anything you remember about axline. It explains the MCP
   tools (`observe`, `act`, …) and what to do when they are missing.
3. If no binary is found, or `guide` fails, tell the user the command you ran and its
   error, and stop. Don't try another copy: it may be a different build.
