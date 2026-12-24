#!/bin/sh
# Prints what CHANGELOG.md says about one version, for its release: sh .github/notes.sh 0.3.0. A version nobody described is not released.
set -eu
cd "$(dirname "$0")/.."
notes=$(awk -v v="${1#v}" '/^## / { on = ($2 == v); next } on' CHANGELOG.md)
printf '%s\n' "$notes" | grep -q '^- ' || { echo "CHANGELOG.md does not say what is new in ${1#v}" >&2; exit 1; }
printf '%s\n' "$notes" | sed '/./,$!d'
