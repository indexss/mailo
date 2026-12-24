#!/bin/sh
# Writes what an installed mailo reads to learn of a newer one: sh tools/manifest.sh v1.2.3 FOLDER NOTES > latest.json
# FOLDER holds the zip of each kind of Mac, NOTES is a file with what is new. It is published beside the zips.
set -eu
python3 - "$1" "$2" "$3" <<'PY'
import hashlib, json, os, re, sys
tag, folder, notes = sys.argv[1:]
if not re.fullmatch(r"v\d+\.\d+\.\d+", tag): sys.exit(f"{tag} is not a tag like v1.2.3")
platforms = {}
for ours, theirs in (("arm64", "macos-aarch64"), ("x86_64", "macos-x86_64")):
    name = f"mailo-macos-{ours}.zip"; path = os.path.join(folder, name)
    with open(path, "rb") as f: data = f.read()
    # Of this very version, so that a newer one cannot slip in between.
    platforms[theirs] = {"url": f"https://github.com/indexss/mailo/releases/download/{tag}/{name}", "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
with open(notes, encoding="utf-8") as f: said = f.read().strip()
print(json.dumps({"id": "app.mailo.desktop", "version": tag[1:], "notes": said, "platforms": platforms}, indent=2, ensure_ascii=True))
PY
