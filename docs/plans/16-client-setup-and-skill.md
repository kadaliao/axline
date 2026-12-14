# 16. Client setup and an agent skill

- **Status:** planned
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

- `cli.ts` has `run`, `observe`, `mcp`, `doctor` and `cache`. No setup or guide command.
- `scripts/install.sh` ends with "Register the MCP server in your agent: command =
  $DEST/axline, args = ["mcp"]".
- The MCP server instructions are the `INSTRUCTIONS` constant in `mcp.ts`. `docs/mcp.md`
  repeats them in prose under "Tips for callers".
- No skill in the repository.

## Plan

1. **`axline setup <client>`** for `claude-code`, `codex`, `cursor`, `claude-desktop`,
   `opencode` and `gemini`, plus `axline setup` alone to list them with whether each is
   installed and already has axline.
   - The command written is the running binary (`process.execPath` for a release build,
     `bun` plus the absolute path of `mcp.ts` from a checkout), so the path is always
     right.
   - Claude Code: run `claude mcp add axline -- <path> mcp` (with `--scope user` when asked)
     rather than editing `~/.claude.json` behind its back.
   - opencode: `opencode mcp add axline --global -- <path> mcp` when `opencode` is on
     `PATH` (it writes `mcp.servers.axline` into the global config itself, see `add.ts` in
     `packages/cli/src/commands/handlers/mcp/`); otherwise edit
     `~/.config/opencode/opencode.json` or `.jsonc`, keeping comments, in the format the
     file already uses (`mcp.servers` or 1.x `mcp`).
   - Codex: `~/.codex/config.toml` (or `$CODEX_HOME`), `[mcp_servers.axline]`. Cursor:
     `~/.cursor/mcp.json`. Claude Desktop: its `claude_desktop_config.json`. Gemini CLI:
     check its current docs for the file and format before writing it.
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
  listing the client's MCP servers: `opencode mcp list`, `claude mcp list`), and running
  setup twice changes nothing the second time.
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
