# 16. Client setup and an agent skill

- **Status:** in progress
- **Priority:** P1. Connecting axline to an agent is the second thing every new user does,
  right after installing it, and today it means copying a snippet and fixing a path by
  hand.
- **Depends on:** (08) helps: with Homebrew the installed path changes, and setup should
  write whatever path is running. Plan 13 later adds the shell commands to the guide.
- **Size:** one session

## Why

- **Every client has its own format.** `docs/mcp.md` shows four: a `claude mcp add`
  command, TOML for Codex, `mcpServers` JSON for Cursor and Claude Desktop, and YAML for
  DeepSeek Harness. opencode ([anomalyco/opencode](https://github.com/anomalyco/opencode),
  formerly sst/opencode, about 233k stars on 2026-12-14) is a fifth and differs again:
  servers live under `mcp.servers` (2.x) or `mcp` (1.x), the command is one array, and
  variables go in `environment`, not `env`
  ([MCP servers](https://github.com/anomalyco/opencode/blob/v2.5.1/services/site/src/docs/content/mcp-servers.mdx),
  [migrating from V1](https://github.com/anomalyco/opencode/blob/v2.5.1/services/site/src/docs/content/migrate-v1.mdx)).
  The generic JSON snippet doesn't work there. This change adds an opencode section to
  `docs/mcp.md`; the plan makes the setup a command.
- **The path is the usual mistake.** JSON and TOML need the full path to `axline`. The
  release install, a Homebrew install and a source checkout each put it somewhere else.
- **Others ship installers.**
  - [iFurySt/open-computer-use](https://github.com/iFurySt/open-computer-use) (MIT):
    `install-codex-mcp` (writes `~/.codex/config.toml`, or `CODEX_HOME`),
    `install-claude-mcp` (`~/.claude.json`), `install-gemini-mcp [--scope user]`,
    `install-opencode-mcp` (`~/.config/opencode/opencode.json`, "or the active config
    file") and `install-codex-plugin`.
  - [OpenAra](https://github.com/reason-machines/OpenAra): the same set plus Cursor. Its
    README says `install-opencode-mcp` "writes `mcpServers.openara` into
    `~/.config/opencode/opencode.json`", a key that is in neither of the formats
    opencode documents. Don't copy it.
  - ghost-os's `ghost setup` handles permissions, MCP configuration, recipes and its
    vision model in one command; cua's installer offers to set up Claude Code, Codex,
    Cursor and others during sign-in (their READMEs).
- **Skills.** Agents that load skills (Claude Code, Codex, opencode and others) learn a
  tool's loop from a `SKILL.md`. [vercel-labs/skills](https://github.com/vercel-labs/skills)
  (MIT) installs one into any of 79 agents with `npx skills add <repo> --skill <name>`.
  - Orca's skill is a short stub
    ([`skills/orca-computer-use/SKILL.md`](https://github.com/stablyai/orca/blob/main/skills/orca-computer-use/SKILL.md)):
    it tells the agent how to find the right executable, then to run
    `orca skills get computer-use`, which prints the guide built into that binary. The
    guide always matches the installed version, and the stub rarely changes. If the
    chosen executable can't run, the stub says to report the error and stop rather than
    try another one, which might be a different build.
  - iFurySt/open-computer-use ships a whole skill
    (`npx skills add iFurySt/open-computer-use --skill open-computer-use`).
- **A name clash, now resolved by the rename.** iFurySt/open-computer-use (3.2k stars,
  started 2026-04-17) is installed as `npm i -g open-computer-use` or from its own
  Homebrew tap, and its binary is called `ocu`. Its MCP server and skill are both named
  `open-computer-use`. Until 0.7 this project was also open-computer-use, with a binary
  called `ocu` and an MCP server reporting `open-computer-use`, so a user who had both got
  whichever `ocu` came first on `PATH`. This project is now axline (command `axline`, MCP
  server `axline`). What is left: installs upgraded from 0.7 keep an `ocu` link to
  `axline` for old configs (see `scripts/install.sh`), and that `ocu` can still be
  shadowed by, or shadow, the other project's.

## Current state in axline

- `cli.ts` has `run`, `observe`, `mcp`, `doctor`, `cache` and `version` (`--version`). No
  setup or guide command. `versionLine()` in `version.ts` prints the version, the
  architecture and the helper; `oldCommandNotice()` in `env.ts` tells a person who ran
  `ocu` that it is now `axline`.
- `scripts/install.sh` ends with "Register the MCP server in your agent: command =
  $DEST/axline, args = ["mcp"]".
- The MCP server instructions are the `INSTRUCTIONS` constant in `mcp.ts`. It is a
  template: the stuck line names `click_visual` / `read_visual` only when a vision key is
  set (`hasVision`), so the text the module exports has to be a function of that flag.
  `docs/mcp.md` repeats them in prose under "Tips for callers".
- No skill in the repository.
- **Where the binary is.** Releases are two archives (arm64, x86_64); `install.sh` copies
  them to `~/.local/share/axline`, and Homebrew keeps them in
  `/opt/homebrew/Cellar/axline/<version>/libexec`, linked as
  `/opt/homebrew/opt/axline/bin/axline`. In a compiled Bun binary `process.execPath` is
  the resolved file, not the link it was started through (checked with Bun 1.4.5: a
  binary run as `opt/bin/p`, a link to `../libexec/p`, reports `.../libexec/p`), and
  `process.argv` is `["bun", "/$bunfs/root/<name>", ...]`. So for a Homebrew install
  `execPath` is the Cellar path that the next `brew upgrade` deletes; setup must map
  `<prefix>/Cellar/<formula>/<version>/...` back to `<prefix>/opt/<formula>/...`. The
  same goes for `bun` itself from a checkout (`/opt/homebrew/Cellar/bun/1.4.5/bin/bun`).

## What the clients do today

Checked on 2026-12-14 on this Mac, in scratch folders (`HOME`, `CLAUDE_CONFIG_DIR`,
`CODEX_HOME` and `XDG_*` pointed there):

- **Claude Code 2.1.346.** `claude mcp add [-s local|user|project] <name> -- <cmd...>`
  writes `mcpServers.<name>` with `type: "stdio"` into `~/.claude.json`, or
  `$CLAUDE_CONFIG_DIR/.claude.json`, and keeps a copy in `backups/`. The default scope is
  `local`, which ties the server to the folder setup ran in; a desktop tool belongs in
  `user`. Adding a name that exists fails ("already exists in user config"), so a
  changed path needs `claude mcp remove` first.
- **Codex 0.172.0.** `codex mcp add <name> -- <cmd...>` writes `[mcp_servers.<name>]`
  with `command` and `args` to `$CODEX_HOME/config.toml`, but it rewrites the file and
  drops comments (a trailing `# comment` on another server's line was lost). `codex mcp
  list` and `codex mcp get <name> --json` read it back.
- **opencode 1.19.6** is what is installed here, not 2.x. Its `mcp add` has no
  `--global` (it prints its usage and fails); with a name and a command after `--` it
  writes `mcp.<name>` into the global config (`$XDG_CONFIG_HOME/opencode/opencode.json`,
  else `opencode.jsonc`) with jsonc-parser, keeping comments. 2.5.1's `add.ts` takes
  `--global` and always writes `mcp.servers.<name>`. Both replace an existing entry
  whole (a user's `environment` or `enabled` would go) and neither keeps a backup.
- **Gemini CLI** (v0.73.0 docs, `docs/tools/mcp-server.md`; not installed here):
  `mcpServers.<name>` with `command`, `args`, `env` in `~/.gemini/settings.json`;
  `gemini mcp add` defaults to the project's `.gemini/settings.json`.
- **Cursor** (not installed here): `mcpServers.<name>` with `command`, `args`, `env` in
  `~/.cursor/mcp.json`. Its docs page (`cursor.com/docs/context/mcp`) now redirects to
  `docs.grok.com/build/agents-window/mcp`, which still names `~/.cursor/mcp.json`.
- **Claude Desktop**: `mcpServers.<name>` with `command`, `args` in
  `~/Library/Application Support/Claude/claude_desktop_config.json`
  ([connect local servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers));
  it reads the file only when it starts.

## Plan

1. **`axline setup <client>`** for `claude-code`, `codex`, `cursor`, `claude-desktop`,
   `opencode` and `gemini`, plus `axline setup` alone to list them with whether each is
   installed and already has axline.
   - The command written is the running binary (`process.execPath` for a release build,
     `bun` plus the absolute path of `mcp.ts` from a checkout), so the path is always
     right.
   - A Homebrew install writes `/opt/homebrew/opt/axline/bin/axline`, not the Cellar
     path (see "Where the binary is"); likewise `bun` from Homebrew.
   - Claude Code: run `claude mcp add --scope user axline -- <path> mcp` rather than
     editing `~/.claude.json` behind its back, which Claude Code rewrites while it runs.
     User scope by default, `--scope` to choose another. Setup reads the file (never
     writes it) to see whether `axline` is there already, and runs `claude mcp remove`
     first when its path is different.
   - opencode: edit the global config itself rather than run `opencode mcp add`, whose
     flags differ between 1.x and 2.x and which drops the rest of an existing entry.
     `$XDG_CONFIG_HOME/opencode/opencode.json` or `.jsonc` (the first that exists, as
     opencode looks), with the same jsonc-parser library opencode uses, in the format the
     file already uses: `mcp.servers` (2.x) or `mcp` (1.x, which 2.x also reads). With no
     MCP servers in it yet, `mcp.servers` if `opencode --version` is 2 or more, else `mcp`.
   - Codex: edit `~/.codex/config.toml` (or `$CODEX_HOME`), `[mcp_servers.axline]`,
     rather than run `codex mcp add`, which drops comments. Cursor: `~/.cursor/mcp.json`.
     Claude Desktop: its `claude_desktop_config.json`. Gemini CLI: `~/.gemini/settings.json`.
     All three `mcpServers.axline` with `command` and `args`.
   - Only `command` and `args` of the entry change; its `env` and anything else stay.
   - Print what will change and ask before writing (`--yes` to skip the question); never
     touch other servers; keep a backup next to the file. Never print environment
     values, only names.
   - Afterwards, say which app needs Accessibility (the terminal for command-line
     agents, the app itself for GUI ones), as `docs/mcp.md` does, and suggest
     `axline doctor` from there.
2. **`axline guide`** prints the guide for agents: the MCP server instructions plus a short
   setup and troubleshooting part. Generate it from the same text as `INSTRUCTIONS`
   (move the constant to its own module) so the two can't drift; `AGENTS.md` asks for
   the prompts to stay consistent.
3. **A skill stub** in `skills/<name>/SKILL.md`, installable with
   `npx skills add kadaliao/axline --skill axline`. Like Orca's: when to use
   axline (an app window that the shell can't reach), how to find the binary
   (`axline` on `PATH`, else `~/.local/share/axline/axline`), then run `axline guide`; stop and
   report if that fails. With MCP configured, the guide tells the agent to use the MCP
   tools; plan 13 adds the shell loop for agents without MCP.
   - The skill is named `axline` (`skills/axline/SKILL.md`), which can't be mistaken
     for iFurySt's `open-computer-use`.
4. **The old name.** `axline doctor` and `axline setup` print which binary is running (its
   path and version, from plan 02's version command). When an `ocu` on `PATH` is not a
   link to this install, warn that configs still calling `ocu` reach another program
   (most likely iFurySt's), and offer to rewrite the ones setup knows to `axline`.
5. **Docs** in both languages: README (setup as the first step after installing),
   `docs/mcp.md` (setup command first, manual snippets after), troubleshooting, and the
   install script's last lines.

## Out of scope

- Codex plugins and Claude Code plugins with marketplaces.
- Installing the skill from `axline setup`: `npx skills` already does that for every agent.
- An npm package for axline itself (plan 08 leaves npm out).

## Done when

- From a release install and from a checkout, `axline setup opencode`, `axline setup codex`
  and `axline setup claude-code` produce a working server in that client (each checked by
  listing the client's MCP servers: `opencode mcp list`, `codex mcp list`, `claude mcp
  list`), and running setup twice changes nothing the second time.
- `axline guide` and the MCP instructions come from one source, with a unit test.
- `npx skills add` installs the skill into Claude Code and opencode, and an agent with
  the skill and the MCP server completes the Calculator task from the README.
- Docs and changelogs in both languages.

## Notes

- opencode 2.x loads MCP tools through "Code Mode" by default and exposes them to the
  model as code to run; `"codemode": false` keeps a server's tools on the model's
  normal tool list. axline hasn't been tried under Code Mode, and its replies (short text
  screens, an image from `screenshot`) were designed for direct tool calls. Test both
  and set `codemode` in what setup writes accordingly.
- opencode runs one local server per open directory unless `pool` is `true`, which also
  needs a fixed `cwd`. Two axline servers on one desktop can send input at the same time;
  check whether `pool: true, cwd: "~"` is the better default.

## Outcome (so far)

Still `in progress`: two "Done when" checks need the desktop or the published repository.

**Shipped.**

- `axline setup [client]` (`core/src/setup.ts`) for `claude-code`, `codex`, `opencode`,
  `cursor`, `claude-desktop` and `gemini`, as described under Plan, with `--yes` and
  `--scope`. The command it writes comes from `self.ts`: `stablePath()` maps a Homebrew
  Cellar path back to `opt/<formula>/bin/<name>` (for `bun` too). JSON and JSONC go
  through jsonc-parser, but with insertions laid out by setup: jsonc-parser's own
  formatting rewrote a neighbouring server that shared a line with the insertion point.
  Codex's TOML is edited line by line and the result is parsed again (Bun's TOML parser)
  and compared with the original, minus our entry, before anything is written; an
  inline-table or dotted-key entry is refused with what to change by hand.
- Old entries: one named `ocu` or `open-computer-use`, or running `ocu`, that resolves to
  an axline binary (or bun with a checkout's `core/src/mcp.ts`) becomes the `axline` entry,
  keeping its env; with an `axline` entry already there it is removed. One that runs
  another program is left alone and listed: it may be meant for iFurySt's tool. For
  Claude Code, old entries are listed with the `claude mcp remove` command, not removed.
  `ocuWarning()` in `doctor` and `setup` warns when the `ocu` on `PATH` is not axline.
- `axline guide` (`guide.ts`): a heading line, `instructions(hasVision)` and an 860
  character setup and troubleshooting part; 4,252 characters without a vision key, 4,301
  with one. The instructions moved to `instructions.ts` unchanged: the template literal is
  byte for byte the same, and the instructions the server sends at initialize (captured
  with `AXLINE_MAC_BIN=/bin/cat`) have the same SHA-256 before and after, with and without
  a vision key.
- `skills/axline/SKILL.md`. `npx skills@1.11.0 add <checkout> --skill axline -a claude-code
  -a opencode -y`, run in a scratch project and with a scratch `HOME` (`-g`), found the
  skill and installed it into `.agents/skills/axline` with a `.claude/skills` link.
- 41 unit tests in `setup.test.ts`: comments kept, an `axline` entry pointing elsewhere,
  unparsable files, second runs, backups, links, old names, the Claude Code commands, no
  values in output.

**Checked in scratch folders** (`HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `XDG_*`), with a
compiled binary in a fake Homebrew layout and then from the checkout: `axline setup codex`,
`opencode` and `claude-code` each wrote or ran what the table in `docs/mcp.md` says;
`codex mcp list` (0.172.0), `opencode mcp list` (1.19.6, "connected") and `claude mcp list`
(2.1.346, "Connected") showed the server; the second run of each changed nothing; going
from the release path to the checkout replaced the path in all three. The clients started
the server with `AXLINE_MAC_BIN=/bin/cat`, so no helper ran. Cursor, Claude Desktop and
Gemini CLI were checked only by the files setup wrote.

**Checked after pushing** (2026-12-14): `npx skills@1.11.0 add kadaliao/axline --skill axline
-a claude-code -a opencode` from GitHub, into a scratch project, installed the same
`SKILL.md` as the repository's (`.agents/skills/axline`, linked for Claude Code); and
`axline doctor` from a checkout printed its `binary:` line.

**What remains.**

- An agent with the skill and the MCP server completes the Calculator task from the
  README. Needs the desktop.
- opencode 2.x: not installed here, so `mcp.servers` was checked only against 2.5.1's
  source, and Code Mode (the `codemode` note) and `pool` are untried. Setup sets neither.
