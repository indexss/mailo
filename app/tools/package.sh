#!/bin/sh
# Builds mailo.app with everything it needs inside, and its zip: sh tools/package.sh FOLDER
set -eu
mkdir -p "$1"; out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
arch=$(uname -m)
nsh package --target macos --sign - -o "$out"
app=$out/mailo.app
in=$app/Contents/MacOS
bun build --compile --minify --bytecode core/main.ts --outfile "$in/mailo-core"
xcrun swiftc -O tools/notify.swift -o "$in/mailo-notify"
# From the inside out; what the app may do stays as it was signed.
rights=$out/rights.xml
codesign -d --entitlements - --xml "$app" > "$rights" 2>/dev/null || true
codesign --force --sign - --identifier app.mailo.core "$in/mailo-core"
codesign --force --sign - --identifier app.mailo.desktop "$in/mailo-notify"
if [ -s "$rights" ]; then codesign --force --sign - --entitlements "$rights" "$app"; else codesign --force --sign - "$app"; fi
rm -f "$rights" "$out/nsh-macos-app.rsp"
codesign --verify --deep --strict "$app"
bun tools/smoke.ts "$in/mailo-core"
zip=mailo-macos-$arch.zip
ditto -c -k --norsrc --noextattr --keepParent "$app" "$out/$zip"
(cd "$out" && shasum -a 256 "$zip" > "$zip.sha256")
echo "$out/$zip"
