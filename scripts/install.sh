#!/bin/bash
# First install of the browser on a Mac that does not have the project:
#
#   curl -fsSL https://raw.githubusercontent.com/sujalsin/browser/main/scripts/install.sh | bash
#
# Downloads the newest release for this Mac's processor, checks the download
# against the checksum in the release's list, and puts the app in
# /Applications. After that the browser updates itself (Settings → Security).
set -euo pipefail

REPO="${BROWSER_REPO:-sujalsin/browser}"
APP="Browser.app"
case "$(uname -m)" in
  arm64) ARCH="arm64" ;;
  x86_64) if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then ARCH="arm64"; else ARCH="x64"; fi ;;
  *) echo "This Mac's processor is not supported."; exit 1 ;;
esac
[ "$(uname -s)" = "Darwin" ] || { echo "This installs the Mac app; run it on the Mac."; exit 1; }

BASE="https://github.com/$REPO/releases/latest/download"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "▸ Looking up the newest release of $REPO"
curl -fsSL "$BASE/release.json" -o "$WORK/release.json" || { echo "✗ No release found. Make one with: npm run release"; exit 1; }
# The list names one zip per processor, with its checksum.
NAME="$(/usr/bin/plutil -extract "assets.$ARCH.name" raw "$WORK/release.json" 2>/dev/null || true)"
SHA="$(/usr/bin/plutil -extract "assets.$ARCH.sha256" raw "$WORK/release.json" 2>/dev/null || true)"
[ -n "$NAME" ] && [ -n "$SHA" ] || { echo "✗ The newest release has no build for this Mac ($ARCH)."; exit 1; }
case "$NAME" in *[!A-Za-z0-9._-]*|"") echo "✗ The release list looks wrong."; exit 1 ;; esac

echo "▸ Downloading $NAME"
curl -fL --progress-bar "$BASE/$NAME" -o "$WORK/$NAME"
echo "▸ Checking the download"
GOT="$(shasum -a 256 "$WORK/$NAME" | cut -d' ' -f1)"
[ "$GOT" = "$SHA" ] || { echo "✗ The download does not match the release (expected $SHA, got $GOT)."; exit 1; }

ditto -x -k "$WORK/$NAME" "$WORK/app"
[ -x "$WORK/app/$APP/Contents/MacOS/Browser" ] || { echo "✗ The download does not contain the browser."; exit 1; }
codesign --verify --deep --strict "$WORK/app/$APP" || { echo "✗ The downloaded app is damaged."; exit 1; }

DEST="/Applications"
[ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
if pgrep -f "^$DEST/$APP/Contents/MacOS/Browser" >/dev/null 2>&1; then
  echo "✗ The browser is open. Quit it (⌘Q) and run this again."; exit 1
fi
echo "▸ Installing to $DEST/$APP"
rm -rf "$DEST/$APP.new"
ditto "$WORK/app/$APP" "$DEST/$APP.new"
rm -rf "$DEST/$APP"
mv "$DEST/$APP.new" "$DEST/$APP"
open "$DEST/$APP"

cat <<'DONE'

✓ Installed.

  If macOS asks whether "Browser" may use "Browser Safe Storage" in your keychain,
  enter your Mac password and choose "Always Allow".
  For Netflix and the like nothing more is needed: the app was signed when it was built.
DONE
