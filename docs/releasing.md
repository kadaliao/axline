# Releasing

**English** · [简体中文](releasing.zh-CN.md)

For maintainers. A release is a git tag plus a GitHub release with two single-binary
archives, one for Apple silicon (`macos-arm64`) and one for Intel (`macos-x86_64`), and
their `checksums.txt`. Pushing the tag builds them and makes a draft release; you publish
it. Versions follow [semantic versioning](https://semver.org/); before 1.0, a minor
version may change the screen format or tool behavior, and the changelog says how.

## Checklist

1. **Measure.** Run the benchmarks that cover what changed, and the previous release on
   the same machine the same day (see [benchmarks](benchmarks.md)). If the numbers changed,
   replace them in `docs/benchmarks.md` and `docs/benchmarks.zh-CN.md`: those pages keep only
   the latest measurements. After a new comparison, also redraw the chart
   (`bun docs/assets/vs-chart.ts`).
2. **Bump the version** in `core/package.json` (`"version"`). It is the only place:
   `axline --version`, `axline doctor` and the MCP server read it from there, and the
   release workflow and `release.sh` refuse a tag that isn't `v` plus this version.
3. **Update the changelog.** In `CHANGELOG.md` and `CHANGELOG.zh-CN.md`, rename
   *Unreleased* / *未发布* to the new version and date, add a new empty *Unreleased*
   section, and add the compare link at the bottom.
4. **Check.**

   ```sh
   (cd core && bun test && bun run typecheck)
   bun scripts/check-docs.ts
   ```

5. **Commit and tag.**

   ```sh
   git commit -am "release: v0.9.0"
   git tag v0.9.0
   git push origin master v0.9.0
   ```

6. **Wait for the draft.** The tag starts the release workflow
   (`.github/workflows/release.yml`):

   ```sh
   gh run watch "$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   It checks the tag against `core/package.json` first, on Linux, so a wrong tag fails within
   seconds. Then, on a hosted Apple silicon Mac, it runs the CI checks and
   `scripts/release.sh`, which builds both archives, checks each binary's architecture,
   signature and minimum macOS, runs `axline --version` and an MCP handshake (the x86_64 one
   under Rosetta, when the runner has it) and writes `checksums.txt`. The job summary shows
   that output. Last, it makes a **draft** release with the archives, the checksums and the
   changelog section as notes. Nothing is published, and the Homebrew tap only follows
   published releases. If no macOS runner is free, see
   [below](#when-no-macos-runner-comes).
7. **Try the archives** on a clean path before publishing:

   ```sh
   cd "$(mktemp -d)" && gh release download v0.9.0 -R kadaliao/axline
   shasum -a 256 -c checksums.txt
   tar xzf axline-v0.9.0-macos-arm64.tar.gz
   env -u AXLINE_HOME -u OCU_HOME HOME="$PWD" sh axline-v0.9.0-macos-arm64/install.sh
   "$PWD/.local/share/axline/axline" --version
   "$PWD/.local/share/axline/axline" doctor
   ```

   With `HOME` pointed at the scratch folder, the links the installer makes
   (`~/.local/bin/axline`, and those for an earlier ocu install) stay inside it, so your
   own install is not touched. To try the upgrade from ocu, put an old install in
   `$PWD/.local/share/ocu` first. The x86_64 archive runs the same way through
   `arch -x86_64` if Rosetta is installed; its first start takes about 20 seconds. Say in
   the notes whether it was tried on an Intel Mac.
8. **Publish.** Edit the draft's notes on the release page, then publish it there or with
   `gh release edit v0.9.0 --draft=false`.

   Release notes: one or two sentences on what the release is about, the measured
   numbers if it is a speed release, the latest comparison with agent-desktop (the
   totals, with a link to [benchmarks](benchmarks.md#compared-with-agent-desktop)), the
   user-visible changes, behavior changes for MCP callers, known limits, and the install
   lines (the workflow adds them).
9. **Update Homebrew.** `gh workflow run bump.yml -R kadaliao/homebrew-tap` moves the
   `axline` formula to the new release at once (it also runs every 6 hours). The first
   release with an x86_64 archive also switches the formula to both architectures; see
   [plan 08](plans/08-distribution.md#switching-the-formula).

## When no macOS runner comes

GitHub sometimes runs short of hosted macOS runners: this repository's first CI run waited
15 minutes and was cancelled. The `build` job then shows *Waiting for a runner to pick up
this job*, and no draft appears. Its 30-minute timeout only counts once a runner has picked
it up; GitHub drops a job after 24 hours in the queue. You can:

- wait: it starts by itself, and a late draft does no harm;
- cancel it (`gh run cancel <run id>`) and re-run it later (`gh run rerun <run id>`). A
  re-run updates the draft it made before, and refuses to touch a published release;
- build on your own Mac instead (next section).

To try the workflow without a tag, run `gh workflow run release.yml`: it runs the checks and
both builds, keeps the archives as a run artifact for 3 days, and makes no release.

## Building locally

`scripts/release.sh` is what the workflow runs, and works on any Mac with the Xcode command
line tools, Bun and network access (it fetches Bun's runtime for each architecture from
npm, so the archives don't depend on how your own `bun` was built):

```sh
./scripts/release.sh v0.9.0
# -> dist/axline-v0.9.0-macos-arm64.tar.gz, dist/axline-v0.9.0-macos-x86_64.tar.gz,
#    dist/checksums.txt
```

Each archive holds `axline` (the core compiled with Bun, no Bun needed to run it),
`axline-mac`, `install.sh`, both READMEs and the license. The script stops before building
anything if the tag doesn't match `core/package.json`, and stops if a binary has the wrong
architecture, a signature that doesn't verify, or needs a newer macOS than the helper's
(`mac/Package.swift`). It runs each architecture that your Mac can run, and says which it
couldn't. Then make the draft yourself and go on from step 7:

```sh
gh release create v0.9.0 dist/*.tar.gz dist/checksums.txt \
  --draft --verify-tag --title v0.9.0 --notes-file notes.md
```
