#!/bin/sh
# Install into ~/.local/share/axline and link ~/.local/bin/axline.
#
# Up to 0.7 this tool was called ocu and installed into ~/.local/share/ocu, linked as ~/.local/bin/ocu. MCP configs
# and scripts written then still name those paths, so they are kept working with the new files: in an old install
# folder, the ocu and ocu-mac files (the two this script used to copy there) become links to axline and axline-mac.
# Nothing else in that folder is touched and the folder is not removed. ~/.local/bin/ocu is pointed at axline when it
# is a link to an install of ours, or when it is missing and an old install was found; any other ocu (another tool's)
# is left alone. A fresh install creates no ocu at all.
set -e
SRC=$(cd "$(dirname "$0")" && pwd)
# AXLINE_HOME, or OCU_HOME as it was called before.
DEST=${AXLINE_HOME:-${OCU_HOME:-$HOME/.local/share/axline}}
BIN=$HOME/.local/bin
# A folder that is a link belongs to whatever it points to (for example a Homebrew keg, linked there by hand):
# copying into it or relinking its files would change that other install. Seen on a Mac where ~/.local/share/ocu was
# a link to Homebrew's libexec: the installer replaced the keg's own files with links.
if [ -L "$DEST" ]; then
  echo "not installed: $DEST is a link to $(readlink "$DEST"), so that install is managed from there." >&2
  echo "Update it there, or remove the link (or set AXLINE_HOME to another folder) and run this again." >&2
  exit 1
fi
mkdir -p "$DEST" "$BIN"
# Remove first: overwriting a signed binary in place makes macOS kill it on launch (exit 137).
for f in axline axline-mac; do
  rm -f "$DEST/$f"
  cp "$SRC/$f" "$DEST/$f"
  xattr -d com.apple.quarantine "$DEST/$f" 2>/dev/null || true
  codesign --force -s - "$DEST/$f" 2>/dev/null || true
done
ln -sf "$DEST/axline" "$BIN/axline"
echo "installed: $DEST (axline -> ~/.local/bin/axline)"

# Earlier installs: the default folder, OCU_HOME if one was set, and DEST itself (a reinstall over an old OCU_HOME).
found=""
seen=""
for d in "$HOME/.local/share/ocu" ${OCU_HOME:+"$OCU_HOME"} "$DEST"; do
  case " $seen " in *" $d "*) continue ;; esac
  seen="$seen $d"
  if [ -L "$d" ]; then
    echo "left alone: $d is a link to $(readlink "$d"); its ocu files are managed from there"
    continue
  fi
  for f in ocu ocu-mac; do
    [ -e "$d/$f" ] || [ -L "$d/$f" ] || continue
    if [ "$f" = ocu ]; then new=$DEST/axline; else new=$DEST/axline-mac; fi
    [ "$(readlink "$d/$f")" != "$new" ] || continue  # done by an earlier run
    rm -f "$d/$f"
    ln -s "$new" "$d/$f"
    found="$found $d/$f"
  done
done
[ -z "$found" ] || echo "earlier ocu install: now links to the new files:$found"

link=$BIN/ocu
if [ -L "$link" ]; then
  target=$(readlink "$link")
  case "$target" in
    "$DEST/axline" | "$DEST/ocu" | "$HOME/.local/share/ocu/ocu" | "${OCU_HOME:-$HOME/.local/share/ocu}/ocu")
      ln -sf "$DEST/axline" "$link"
      echo "kept the old command: ~/.local/bin/ocu -> axline" ;;
    *) echo "left alone: ~/.local/bin/ocu points to $target, not to an install of this tool" ;;
  esac
elif [ -e "$link" ]; then
  echo "left alone: ~/.local/bin/ocu is not a link to this tool"
elif [ -n "$found" ]; then
  ln -s "$DEST/axline" "$link"
  echo "kept the old command: ~/.local/bin/ocu -> axline"
fi

echo
echo "Next:"
echo "  1. Connect your agent: axline setup lists the clients; axline setup <client> registers the MCP server"
echo "     (claude-code, codex, opencode, cursor, claude-desktop, gemini). By hand: command = $DEST/axline, args = [\"mcp\"]"
[ -z "$found" ] || echo "     (MCP configs that still name the old ocu path keep working; axline setup <client> renames them.)"
echo "  2. Grant Accessibility (and Screen Recording, for the screenshot fallback) to the terminal / app that will run axline:"
echo "     System Settings > Privacy & Security."
echo "  3. axline doctor"
