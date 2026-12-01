#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST="$ROOT_DIR/manifest.txt"
# shellcheck source=lib/manifest-common.sh
source "$ROOT_DIR/lib/manifest-common.sh"

drifts=0
TMP_RENDER="$(mktemp -d)"
trap 'rm -rf "$TMP_RENDER"' EXIT

while IFS='|' read -r kind repo_rel raw_live; do
  [[ -z "$kind" || "$kind" == \#* ]] && continue
  repo_item="$ROOT_DIR/$repo_rel"
  live_path="$(resolve_live_path "$raw_live")"

  if [[ "$kind" == "dir" ]]; then
    if [[ ! -d "$repo_item" || ! -d "$live_path" ]]; then
      echo "MISSING_DIR: $repo_item <-> $live_path" >&2
      drifts=$((drifts + 1))
      continue
    fi
    if ! diff -rq -x '__pycache__' -x '*.pyc' "$repo_item" "$live_path"; then
      drifts=$((drifts + 1))
    fi
  elif [[ "$kind" == "file" ]]; then
    if [[ ! -f "$repo_item" || ! -f "$live_path" ]]; then
      echo "MISSING_FILE: $repo_item <-> $live_path" >&2
      drifts=$((drifts + 1))
      continue
    fi
    rendered="$TMP_RENDER/$(basename "$repo_item").tmp"
    render_repo_file_to "$repo_item" "$rendered"
    if ! diff -u "$rendered" "$live_path"; then
      drifts=$((drifts + 1))
    fi
  fi
done < "$MANIFEST"

if [[ "$drifts" -gt 0 ]]; then
  echo "PARITY CHECK FAILED: $drifts drifted item(s)." >&2
  exit 1
fi

echo "PARITY CHECK OK: 100% synchronized between repo system/ and live configs."
