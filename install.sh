#!/bin/sh
# Installs mailo, or updates it: curl -fsSL https://raw.githubusercontent.com/indexss/mailo/main/install.sh | sh
set -eu
main() {
  from=${MAILO_FROM:-https://github.com/indexss/mailo/releases/latest/download}
  app=/Applications/mailo.app
  stop() { echo "mailo: $1" >&2; exit 1; }
  [ "$(uname -s)" = Darwin ] || stop "this is the Mac version."
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ] || stop "macOS 14 or newer is needed."
  [ -w /Applications ] || stop "please run this from an administrator account."
  if pgrep -f "^$app/Contents/MacOS/mailo" >/dev/null; then stop "mailo is open. Quit it, then run this again."; fi
  # Under Rosetta uname names the wrong processor.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; else arch=x86_64; fi
  zip=mailo-macos-$arch.zip
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  echo "Downloading mailo for ${arch}…"
  curl -fL --progress-bar -o "$work/$zip" "$from/$zip" || stop "the download failed."
  curl -fsSL -o "$work/$zip.sha256" "$from/$zip.sha256" || stop "the download failed."
  (cd "$work" && shasum -a 256 -c "$zip.sha256" >/dev/null 2>&1) || stop "the download is damaged. Please run this again."
  ditto -x -k "$work/$zip" "$work/new"
  codesign --verify --deep --strict "$work/new/mailo.app" 2>/dev/null || stop "the download is damaged. Please run this again."
  # The old one goes only once the new one is ready.
  if [ -e "$app" ]; then mv "$app" "$work/old.app"; fi
  mv "$work/new/mailo.app" "$app" || { [ ! -e "$work/old.app" ] || mv "$work/old.app" "$app"; stop "it could not be put into Applications."; }
  echo "mailo is in Applications."
  [ -n "${MAILO_QUIET:-}" ] || open "$app"
}
# Everything is inside a function, so that half a download does nothing.
main
