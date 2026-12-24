#!/bin/sh
# Every check once, in a copy, so that the installed mailo is left alone: sh tools/check.sh [quick | only pages.test.tsx [part of a test's name]]
# The window tests run in real windows that stay off the screen (on Linux on a virtual one, where pinyin at the caret cannot be tried). `quick`: without the pictures and the speed.
set -u
if [ "$(uname -s)" = Darwin ]; then os=macos; else
  os=linux
  # A session of its own: without it the windows would use the person's input method, notifications and settings.
  if [ -z "${MAILO_OWN_BUS:-}" ]; then
    unset DISPLAY WAYLAND_DISPLAY
    export PANGO_LANGUAGE=en:zh-cn GSK_RENDERER=gl MAILO_OWN_BUS=1 XDG_RUNTIME_DIR="$(mktemp -d)"
    dbus-run-session --config-file="$(cd "$(dirname "$0")" && pwd)/bus.conf" -- sh "$0" "$@"; code=$?
    rm -rf "$XDG_RUNTIME_DIR"; exit $code
  fi
fi
app=$(cd "$(dirname "$0")/.." && pwd)
copy=${MAILO_COPY:-${TMPDIR:-/tmp}/mailo-check}
# Checks in two folders at once need two ports.
port=${MAILO_PORT:-48711}
mkdir -p "$copy/bin" "$copy/.nsh/shots" "$copy/logs"
rsync -a --delete --exclude .nsh --exclude bin --exclude logs "$app/" "$copy/"
# The first program in nsh.json is the core; it signs in as well.
sed "s#\"/[^\"]*/mailo-core\"#\"$copy/bin/mailo-core\"#; s#\"/[^\"]*/mailo-signin\"#\"$copy/bin/mailo-core\"#" "$app/nsh.json" > "$copy/nsh.json"
cd "$copy" || exit 1
rm -rf logs; mkdir logs
bun build --compile --minify --bytecode core/main.ts --outfile bin/mailo-core > logs/build.txt 2>&1 || { cat logs/build.txt; exit 1; }
# A server with the sample mail, for the window that is to use one.
bin/mailo-core serve --demo --data="$copy/logs/server" --listen=127.0.0.1:$port > logs/server.txt 2>&1 &
served=$!
trap 'kill $served 2>/dev/null' EXIT
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$copy/logs/server/token" ] && break; sleep 0.3; done
printf '{ "link": "%s" }\n' "$(bin/mailo-core link --data="$copy/logs/server" --listen=127.0.0.1:$port)" > data/server.json
if [ "${1:-}" = only ]; then
  nsh test "$2" --target $os --headless --filter "${3:-}" 2>&1; exit $?
fi
window() { nsh test "$1" --target $os --headless > "logs/$(basename "$1" .test.tsx).txt" 2>&1; }
nsh check > logs/types.txt 2>&1 &
runs="${runs:-} $!"
bun test ./core/test > logs/core.txt 2>&1 &
runs="${runs:-} $!"
if [ $os = linux ]; then
  # Every test there has a screen of its own, so they need not wait for each other.
  for f in App compose agent welcome pages settings calendar test/panel test/update test/asked; do window $f.test.tsx & runs="${runs:-} $!"; done
  [ "${1:-}" = quick ] || { window look.test.tsx & runs="${runs:-} $!"; }
  nsh test test/pick.test.tsx > logs/pick.txt 2>&1 & runs="${runs:-} $!"
else
(nsh test test/pick.test.tsx > logs/pick.txt 2>&1; window test/panel.test.tsx; window test/update.test.tsx; window test/asked.test.tsx; [ "${1:-}" = quick ] || window look.test.tsx) &
runs="${runs:-} $!"
(window App.test.tsx; window compose.test.tsx; window ime.test.tsx) &
runs="${runs:-} $!"
(window agent.test.tsx; window welcome.test.tsx; window calendar.test.tsx) &
runs="${runs:-} $!"
(window pages.test.tsx; window settings.test.tsx) &
runs="${runs:-} $!"
fi
wait $runs
if [ "${1:-}" != quick ]; then
  # Alone, for it measures.
  nsh test speed.test.tsx --target $os --headless > logs/speed.txt 2>&1
fi
echo "types: $(tail -1 logs/types.txt)"
echo "core: $(grep -E '^ *[0-9]+ (pass|fail)' logs/core.txt | tr -s ' \n' ' ')"
for f in App agent pages settings calendar compose welcome ime pick panel update asked look speed; do [ -f "logs/$f.txt" ] && echo "$f: $(tail -1 "logs/$f.txt")"; done
grep -hE -A3 '^✗|^\(fail\)|^error [^:]' logs/*.txt | head -60
true
