#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
client="${1:-}"
if [[ -z "$client" ]]; then
  echo "Usage: $0 <claude|codex> [--session <name>] [extra args...]" >&2
  exit 2
fi
shift
exec python3 "$DIR/colab_maya.py" launch-client --client "$client" "$@"
