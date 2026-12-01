#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST="$ROOT_DIR/manifest.txt"
# shellcheck source=lib/manifest-common.sh
source "$ROOT_DIR/lib/manifest-common.sh"

while IFS='|' read -r kind repo_rel raw_live; do
  [[ -z "$kind" || "$kind" == \#* ]] && continue
  dest="$ROOT_DIR/$repo_rel"
  live_path="$(resolve_live_path "$raw_live")"

  if [[ "$kind" == "dir" ]]; then
    mkdir -p "$dest"
    rsync -a --delete --exclude='__pycache__/' --exclude='*.pyc' "$live_path/" "$dest/"
  elif [[ "$kind" == "file" ]]; then
    mkdir -p "$(dirname "$dest")"
    templatize_live_file_to "$live_path" "$dest"
  else
    echo "Unknown manifest kind: $kind" >&2
    exit 1
  fi
done < "$MANIFEST"

chmod +x "$ROOT_DIR/skills/herd-orchestrator/scripts/herd-ctl"
chmod +x "$ROOT_DIR/colab-maya/"*.sh "$ROOT_DIR/colab-maya/colab_maya.py"
echo "Synced live Herd configuration into $ROOT_DIR"
