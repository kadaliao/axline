#!/bin/sh
# Build the macOS release: one self-contained archive per architecture, and their checksums.
#   dist/axline-<tag>-macos-arm64.tar.gz
#   dist/axline-<tag>-macos-x86_64.tar.gz
#   dist/checksums.txt
# The release workflow (.github/workflows/release.yml) runs this on a tag push; it also runs on any Mac with Bun,
# Swift and network access (to fetch Bun's runtimes), as the fallback.
set -eu
cd "$(dirname "$0")/.."
VERSION=${1:-$(git describe --tags --always)}
# core/package.json is the one source of the version; refuse to build an archive whose name says otherwise.
PKG_VERSION=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' core/package.json)
if [ "$VERSION" != "v$PKG_VERSION" ]; then
  echo "release.sh: tag $VERSION does not match core/package.json (version $PKG_VERSION); expected v$PKG_VERSION" >&2
  exit 1
fi
# The oldest macOS the archives may need: the helper's platform in mac/Package.swift.
MIN_MACOS=$(sed -n 's/.*\.macOS(\.v\([0-9]*\)).*/\1/p' mac/Package.swift).0
BUN_VERSION=$(bun --version)

fail() { echo "release.sh: $*" >&2; exit 1; }

# Bun's runtime for a target, as Bun publishes it on npm, checked against the registry's integrity hash.
# `bun build --compile` copies the bun that runs it when the target is the host's, so the archive inherits how that
# bun was built: Homebrew's bun 1.4.5 is built for macOS 26, and v0.8.0's arm64 axline needed macOS 26 because of
# it. The published runtimes are built for macOS 13, like the helper, so both targets use them.
runtime() {
  dir=${TMPDIR:-/tmp}/axline-release/bun-darwin-$1-$BUN_VERSION
  if [ ! -x "$dir/bun" ]; then
    rm -rf "$dir" && mkdir -p "$dir"
    curl -fsSL "https://registry.npmjs.org/@oven/bun-darwin-$1/$BUN_VERSION" -o "$dir/meta.json"
    url=$(bun -e 'console.log(JSON.parse(await Bun.file(process.argv[1]).text()).dist.tarball)' "$dir/meta.json")
    want=$(bun -e 'console.log(JSON.parse(await Bun.file(process.argv[1]).text()).dist.integrity)' "$dir/meta.json")
    curl -fsSL "$url" -o "$dir/package.tgz"
    got=sha512-$(openssl dgst -sha512 -binary "$dir/package.tgz" | openssl base64 -A)
    [ "$got" = "$want" ] || fail "bun-darwin-$1 $BUN_VERSION from npm does not match its integrity hash"
    tar -xzf "$dir/package.tgz" -C "$dir" package/bin/bun
    mv "$dir/package/bin/bun" "$dir/bun"
  fi
  echo "$dir/bun"
}

# Whether macOS version $1 is no newer than $2 (major.minor).
not_newer() {
  awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, "."); exit !(x[1] < y[1] || (x[1] == y[1] && x[2] <= y[2])) }'
}

mkdir -p dist
rm -f dist/checksums.txt
(cd core && bun install --frozen-lockfile >/dev/null)
ARCHIVES=""
for ARCH in arm64 x86_64; do
  case $ARCH in
    arm64) BUN_ARCH=aarch64 TARGET=bun-darwin-arm64 PROC_ARCH=arm64 ;;
    x86_64) BUN_ARCH=x64 TARGET=bun-darwin-x64 PROC_ARCH=x64 ;;
  esac
  NAME=axline-$VERSION-macos-$ARCH
  OUT=dist/$NAME
  rm -rf "$OUT" "$OUT.tar.gz" && mkdir -p "$OUT"

  # A scratch folder per architecture: SwiftPM puts every --arch build in the same Products folder, and
  # .build/release (the dev build that `bun src/cli.ts` falls back to) would be left as the last architecture built.
  SCRATCH=.build/dist-$ARCH
  (cd mac && swift build -c release --arch "$ARCH" --scratch-path "$SCRATCH" >/dev/null)
  cp "$(cd mac && swift build -c release --arch "$ARCH" --scratch-path "$SCRATCH" --show-bin-path)/axline-mac" "$OUT/"
  (cd core && bun build src/cli.ts --compile --minify --target="$TARGET" \
    --compile-executable-path="$(runtime "$BUN_ARCH")" --outfile "../$OUT/axline" >/dev/null)

  for f in axline axline-mac; do
    # One ad hoc signature on every binary. The x86_64 helper comes out unsigned, and the x86_64 core keeps Bun's
    # Developer ID signature with the hardened-runtime flag, which no longer matches once Bun has added our code.
    # Homebrew installs the files as they are, so they must be valid in the archive.
    codesign --force -s - "$OUT/$f" 2>/dev/null
    codesign --verify "$OUT/$f" || fail "$OUT/$f: signature does not verify"
    archs=$(lipo -archs "$OUT/$f")
    [ "$archs" = "$ARCH" ] || fail "$OUT/$f is built for $archs, not $ARCH"
    minos=$(vtool -show-build "$OUT/$f" | awk '$1 == "minos" { print $2 }')
    not_newer "$minos" "$MIN_MACOS" || fail "$OUT/$f needs macOS $minos; the archives promise $MIN_MACOS"
  done
  echo "$NAME: axline and axline-mac are $ARCH, need macOS $MIN_MACOS, signed ad hoc"

  # Run it if this Mac can (x86_64 needs Rosetta on Apple silicon; an Intel Mac can't run arm64).
  if arch "-$ARCH" /usr/bin/true 2>/dev/null; then
    line=$(arch "-$ARCH" "$OUT/axline" --version)
    case $line in "axline $PKG_VERSION ($PROC_ARCH, "*) ;; *) fail "$OUT/axline --version printed: $line" ;; esac
    echo "  ran: $line"
    echo "  ran: $(bun scripts/mcp-handshake.ts "$PKG_VERSION" arch "-$ARCH" "$OUT/axline")"
  else
    echo "  not run: this Mac can't run $ARCH binaries"
  fi

  cp scripts/install.sh README.md README.zh-CN.md LICENSE "$OUT/"
  tar -C dist -czf "$OUT.tar.gz" "$NAME"
  ARCHIVES="$ARCHIVES $NAME.tar.gz"
done
# shellcheck disable=SC2086 # two plain file names
(cd dist && shasum -a 256 $ARCHIVES >checksums.txt)
echo
echo "dist/checksums.txt:"
cat dist/checksums.txt
