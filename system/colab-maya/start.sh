#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "${1:-}" != -* && -n "${1:-}" ]]; then
  preset="$1"
  shift
  exec python3 "$DIR/colab_maya.py" start --preset "$preset" "$@"
fi
exec python3 "$DIR/colab_maya.py" start "$@"
