# 08. Homebrew and Intel builds

- **Status:** in progress (0.9.0 has both archives and the formula; the workflow's draft step has not run; see [Outcome](#outcome))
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

## Switching the formula

The tap's `Formula/axline.rb` stays Apple silicon only until a release has both archives.
The change for both architectures was written and reviewed separately (an uncommitted
change in a clone of the tap): `on_arm` and `on_intel` blocks with one `url` and one
`sha256` each, `depends_on macos: :ventura` instead of `depends_on arch: :arm64` (the
archives need macOS 13, like the helper), a `test do` running `axline --version`, and the
tap README's row. Its `on_intel` block names the v0.8.0 x86_64 archive, which doesn't exist,
with a placeholder `sha256` of zeros, so it must not be committed as it is. At the first
release with an x86_64 archive:

1. Publish the draft and check that it has both archives and `checksums.txt`.
2. In the tap, `git pull`, then:
   - if `Formula/axline.rb` is still at 0.8.0, apply the change and run
     `python3 scripts/bump.py axline`. It moves both `url` lines to the new version and
     downloads both archives to compute their `sha256`;
   - if `bump.yml` has already moved the Apple-silicon-only formula to the new version,
     apply the change by hand with the new version in both `url` lines and the two
     `sha256` values from the release's `checksums.txt`.
3. Compare both `sha256` with `checksums.txt`, run `brew install kadaliao/tap/axline`,
   `brew test axline` and `axline doctor` on Apple silicon, then commit and push.

After that, `bump.yml` keeps both blocks up to date with no further changes: `bump.py`
was run against the new shape, simulating a 0.9.0 release with the archives built here,
and it paired each `sha256` with its own architecture's `url`.

No signature step in `install`: `release.sh` signs both binaries ad hoc and verifies them,
Homebrew doesn't quarantine formula downloads, and it has no reason to rewrite these
binaries (they link only system libraries).

## Outcome

In progress. Done in this branch:

- `scripts/release.sh <tag>` builds `axline-<tag>-macos-arm64.tar.gz` and
  `-macos-x86_64.tar.gz` (38.2 and 41.7 MB for 0.8.0; the v0.8.0 arm64 archive was 36.4 MB)
  and `checksums.txt`, in 1 min 38 s on an Apple silicon Mac with empty caches. Two
  builds, no `lipo`: `swift build --arch <arch>` with a scratch folder per architecture
  (SwiftPM puts every `--arch` build in one Products folder), and `bun build --compile
  --target=bun-darwin-<arm64|x64>`. Each binary is checked with `lipo -archs`, signed ad
  hoc and verified, and must not need a newer macOS than the helper. Where the Mac can run
  an architecture, it runs `axline --version` and an MCP initialize handshake
  (`scripts/mcp-handshake.ts`, with a stand-in for the helper, which would ask for
  Accessibility). Under Rosetta the first start of a new x86_64 binary took 21 s, later
  ones 0.3 s.
- Found on the way: v0.8.0's arm64 `axline` needs macOS 26 (`minos 26.0`), because
  `bun build --compile` copies the bun that runs it for the host target, and Homebrew's
  bun 1.4.5 is built for macOS 26. The script now compiles both targets against Bun's
  published runtimes (macOS 13), fetched from npm and checked against the registry's
  integrity hash. The x86_64 runtime also keeps Bun's Developer ID signature with the
  hardened-runtime flag, invalid once our code is added, hence the ad hoc signature.
- `.github/workflows/release.yml`: on a `v*` tag, a Linux job checks the tag against
  `core/package.json` (so a wrong tag fails without waiting for a macOS runner), a
  `macos-latest` job runs the CI checks and `release.sh`, and a Linux job with
  `contents: write`, the only one that can write and running none of the project's code,
  verifies the checksums and creates a draft release (or updates its own draft on a
  re-run; it refuses a published one). `workflow_dispatch` is a dry run with no release.
  Actions are pinned by commit. A missing runner shows as *Waiting for a runner*;
  `timeout-minutes` doesn't count that wait. [Releasing](../releasing.md) says what to do.
- Left out: build-provenance attestation. It needs `id-token: write` and writes a permanent
  entry to Sigstore's public transparency log at build time, before the maintainer has
  seen the draft, and nobody can check it against unsigned, un-notarized archives that
  are verified by `sha256` anyway. Revisit with notarization.

0.9.0 (2026-12-15) was the first release with both archives. Its tag push started the
workflow three times and none got a hosted macOS runner (two waited 15 minutes and were
cancelled by GitHub, the third was cancelled by hand), so the archives were built with
`scripts/release.sh` from the tag on a maintainer's Mac and the draft was made with
`gh release create`, as [releasing](../releasing.md#building-locally) describes. The
formula was switched at that release: both `sha256` values match `checksums.txt`, and on
Apple silicon `brew upgrade`, `brew test axline` and `axline --version` passed with the
new formula; `scripts/bump.py --dry-run` then reported it up to date.

Remaining before `done`:

- A tag push that produces a draft release through the workflow: its `draft` job has never
  run. (`gh workflow run release.yml` on `master` proved the checks and builds on
  2026-12-14, but not the draft step.) `actionlint` was not available, so the workflow is
  unlinted.
- An Intel Mac: none was available. The x86_64 build was run only under Rosetta.
