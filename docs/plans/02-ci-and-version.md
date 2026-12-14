# 02. CI and a version command

- **Status:** done (0.8.0)
- **Priority:** P0
- **Depends on:** nothing
- **Size:** one session (short)

## Why

- Nothing checks a pull request today. Tests, the typecheck, the docs check and the
  helper build all run only when someone remembers.
- There is no way to ask axline its version. The bug template has to ask for "the release
  tag", and `axline doctor` doesn't print one.
- The version is written in two places (`core/package.json` and the `McpServer` call in
  `core/src/mcp.ts`) and can drift.

agent-desktop runs CI on every pull request (unit tests, lint, a release dry run, and
native end-to-end jobs) and has `agent-desktop version`, which prints JSON with the OS,
target and version.

## Current state

- No `.github/workflows/`.
- `core/src/cli.ts` has no `version` or `--version`.
- `scripts/release.sh` takes the version from its argument or `git describe` and doesn't
  check it against `package.json`.
- The two places to bump are also spelled out in `docs/releasing.md` (checklist step 2)
  and in `AGENTS.md` ("Change both").
- `core/tsconfig.json` has no `resolveJsonModule`, which `tsc` needs to typecheck a JSON
  import.

## Plan

1. **`.github/workflows/ci.yml`** on `macos-latest` (Apple silicon), for pull requests
   and pushes to `master`:
   - `oven-sh/setup-bun` with a pinned version;
   - `cd core && bun install --frozen-lockfile && bun test && bun run typecheck`;
   - `bun scripts/check-docs.ts`;
   - `cd mac && swift build -c release`.

   Pin action versions. Keep it under about 5 minutes. No end-to-end job: hosted runners
   can't grant Accessibility. agent-desktop doesn't edit the TCC database either: its
   hosted jobs run unit tests only, and native end-to-end tests run by hand
   (`workflow_dispatch`) on a self-hosted Mac where Accessibility was granted once
   (`.github/workflows/native-e2e.yml`). Plan 04 gives axline a local end-to-end suite that
   could run the same way later.
2. **One source for the version.** `mcp.ts` reads it from `core/package.json` (a JSON
   import works with `bun build --compile`). Add `resolveJsonModule` to
   `core/tsconfig.json`.
3. **`axline version` and `axline --version`** print `axline <version> (<arch>, helper <path>)`.
   `axline doctor` prints the same line first.
4. **Release guard.** `scripts/release.sh` fails when its tag isn't `v` plus the
   `package.json` version.
5. Update the docs that ask for a version: the README commands table, troubleshooting
   ("Reporting a bug"), CONTRIBUTING, the bug report template and SECURITY. Use
   `axline --version` everywhere. Also make `docs/releasing.md` and `AGENTS.md` name
   `package.json` as the one place to bump, and mention CI in CONTRIBUTING.

## Done when

- CI runs on a pull request and passes. The badge is optional.
- `axline --version` works from a release build and from a checkout.
- `release.sh v9.9.9` fails with a clear message when `package.json` says something else.
- Docs in both languages and both changelogs are updated.

## Outcome

Shipped in 0.8.0. CI passed on its first real run, on the push that brought this work to
`master` (2026-12-14): install, unit tests, typecheck, docs check, helper build and the
version line, 42 s on a hosted Apple silicon runner. The attempt before it was cancelled
after 15 minutes without starting: no hosted macOS arm64 runner picked the job up
(GitHub reported capacity constraints), so a failed run with no steps means "run it
again", not a broken build. The badge was left out.

What was checked before the push:

- Every workflow command, run locally on an Apple silicon Mac (Bun 1.4.5) from a clean
  `core/node_modules` and `mac/.build`: `bun install --frozen-lockfile`, `bun test`
  (59 pass), `bun run typecheck`, `bun scripts/check-docs.ts` and
  `swift build -c release` all exit 0, about 20 s in all (the hosted runner will be
  slower; `timeout-minutes` is 15). The workflow also runs `bun src/cli.ts --version`,
  which checks the JSON import.
- Actions pinned by commit: `actions/checkout` v7.0.1, `oven-sh/setup-bun` v2.2.0.
- The version line comes from `core/src/version.ts`, used by the CLI, `doctor` and
  `mcp.ts`. A binary compiled the way `release.sh` builds it prints
  `ocu 0.7.1 (arm64, helper <dir>/ocu-mac)` when run outside the checkout, and its MCP
  `initialize` reply reports version 0.7.1.
- `release.sh v9.9.9` exits 1 with
  `tag v9.9.9 does not match core/package.json (version 0.7.1); expected v0.7.1` before
  calling `swift`, `bun`, `cp` or `tar` (checked with logging stand-ins first on `PATH`).
  With no argument, `git describe` on an untagged commit fails the same way.
