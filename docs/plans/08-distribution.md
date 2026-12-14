# 08. Homebrew and Intel builds

- **Status:** planned
- **Priority:** P1. Installing is the first thing every new user hits.
- **Depends on:** 02 (version command, release guard)
- **Size:** one session

## Why

Installing axline today means `brew install kadaliao/tap/axline`, or `gh release download`,
`tar` and `sh install.sh`, on Apple silicon only: an Intel Mac has to build from source.
Releases are built by hand on the maintainer's Mac with `scripts/release.sh` and
uploaded with `gh release create`, with no checksum file.

## What agent-desktop does

- **npm.** One package carries per-platform binaries in `bin/`
  (`agent-desktop-darwin-arm64`, `-darwin-x64` and their helpers), each with a `.sha256`
  file. `postinstall` checks the digest and hard-links the matching binary. If that
  fails, it downloads the release archive and checks it against `checksums.txt`.
- **Builds.** Separate arm64 and x86_64 builds, x86_64 cross-built on a hosted macOS
  runner. No universal binaries, no notarization. Releases carry build-provenance
  attestations (`.github/workflows/release.yml`).
- **Homebrew.** `brew install agent-desktop` comes from homebrew-core, built from source
  and bumped automatically.

## Current state

- `scripts/release.sh <tag>` builds one archive, `dist/axline-<tag>-macos-<arch>.tar.gz`,
  for the build machine's architecture (`uname -m`), with a plain `swift build -c release`
  and `bun build --compile` (no `--target`). It refuses a tag that isn't `v` plus the
  version in `core/package.json` (`core/src/version.ts` reads it from there). No checksums.
- v0.8.0 (2026-12-14) is on GitHub as `kadaliao/axline` with one asset,
  `axline-v0.8.0-macos-arm64.tar.gz`, uploaded by hand.
- `install.sh` copies to `~/.local/share/axline`, removes quarantine and signs ad hoc.
- CI (`.github/workflows/ci.yml`, plan 02) runs unit tests, typecheck, the docs check,
  the helper build and `--version` on hosted `macos-latest`, actions pinned by commit,
  Bun 1.4.5. Its first run waited 15 minutes for a runner and was cancelled (GitHub
  reported capacity limits for macOS arm64 runners); the re-run took 42 s. A job's
  `timeout-minutes` only counts once a runner has picked it up.
- The tap `kadaliao/homebrew-tap` already has `Formula/axline.rb`: the arm64 archive
  (`depends_on arch: :arm64`), `axline` and `axline-mac` side by side in `libexec`,
  `axline` linked into `bin`, a usage-line test. `formula_renames.json` maps `ocu` to
  `axline`. There is deliberately no `ocu` link in `bin`: another project installs an
  `ocu` command; the caveats tell users to change MCP configs that name the old path.
- The tap's `bump.yml` runs `scripts/bump.py` by hand or every 6 hours. The script
  finds the current version from a `version` line or the first
  `/releases/download/v<ver>/` url, replaces it in `version` and `url` lines only, and
  recomputes every `sha256` by pairing it with the nearest `url`. It understands
  `on_arm`/`on_intel` blocks with one `url` and one `sha256` each (as in
  `open-agent-artifacts.rb`) and the cask form `arch arm:, intel:` with
  `sha256 arm:, intel:`. It reads `releases/latest`, so drafts are never picked up.

## Plan

1. **Both architectures.**
   - Helper: `swift build -c release --arch arm64 --arch x86_64` (or two builds).
   - Core: `bun build --compile --target=bun-darwin-arm64` and `--target=bun-darwin-x64`.
   - Ship one archive per architecture, plus a `checksums.txt`. Don't `lipo` the Bun
     executables: their embedded payload may not survive it.
2. **A release workflow** (`.github/workflows/release.yml`, on tag push): runs the CI
   checks, builds both archives on `macos-latest`, writes checksums, and creates the
   GitHub release as a draft for the maintainer to edit and publish. It must tolerate a
   long wait for a macOS runner, and must refuse a tag that doesn't match
   `core/package.json`. Keep `scripts/release.sh` working locally as the fallback.
   Build-provenance attestation (`actions/attest-build-provenance`) is easy to add;
   decide whether it is worth its permissions (`id-token: write`, `attestations: write`).
3. **Homebrew formula** `Formula/axline.rb` in `kadaliao/homebrew-tap` (the rename,
   `formula_renames.json` and the decision against an `ocu` link are done):
   - a binary download per architecture, in a shape `bump.py` can bump (`on_arm` and
     `on_intel` blocks, one `url` and one `sha256` each), instead of
     `depends_on arch: :arm64`;
   - a `test do` block running `axline --version`;
   - check whether the binaries need the ad hoc signature `install.sh` applies, and add
     it in `install` if so.

   The formula can only point at archives that exist, and v0.8.0 has no x86_64 archive,
   so the switch lands with the first release that has both. Until then the tap stays
   as it is.
4. **Docs.** README install section (Homebrew first, archive second), releasing (the new
   workflow, plus running `gh workflow run bump.yml -R kadaliao/homebrew-tap` after
   publishing), troubleshooting. Both languages.

## Out of scope

npm (Bun users can already run from a checkout), and homebrew-core (needs a build from
source and more users first). Notarization: revisit if Gatekeeper complaints show up.

## Done when

- A tag push produces a draft release with arm64 and x86_64 archives and checksums.
- `brew install kadaliao/tap/axline && axline --version && axline doctor` works on Apple silicon.
  If an Intel Mac is available, test it there too; otherwise say it wasn't tested.
- Install docs are updated in both languages.
