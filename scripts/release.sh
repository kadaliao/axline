#!/bin/sh
# Build a self-contained macOS release: dist/axline-<version>-macos-<arch>.tar.gz
set -e
cd "$(dirname "$0")/.."
VERSION=${1:-$(git describe --tags --always)}
# core/package.json is the one source of the version; refuse to build an archive whose name says otherwise.
PKG_VERSION=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' core/package.json)
if [ "$VERSION" != "v$PKG_VERSION" ]; then
  echo "release.sh: tag $VERSION does not match core/package.json (version $PKG_VERSION); expected v$PKG_VERSION" >&2
  exit 1
fi
ARCH=$(uname -m)
OUT=dist/axline-$VERSION-macos-$ARCH
rm -rf "$OUT" && mkdir -p "$OUT"
(cd mac && swift build -c release)
cp mac/.build/release/axline-mac "$OUT/"
(cd core && bun install --frozen-lockfile >/dev/null && bun build src/cli.ts --compile --minify --outfile "../$OUT/axline")
cp scripts/install.sh "$OUT/"
cp README.md README.zh-CN.md LICENSE "$OUT/"
tar -C dist -czf "$OUT.tar.gz" "$(basename "$OUT")"
echo "$OUT.tar.gz"
