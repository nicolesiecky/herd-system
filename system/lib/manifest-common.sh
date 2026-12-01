#!/usr/bin/env bash
# Shared manifest path & {{HOME}} template rendering helpers for Herd install/parity/sync scripts.

resolve_live_path() {
  local raw="$1"
  local clean_home="${HOME%/}"
  case "$raw" in
    '$HOME')
      printf '%s\n' "$clean_home"
      ;;
    '$HOME'/*)
      printf '%s/%s\n' "$clean_home" "${raw#\$HOME/}"
      ;;
    *)
      printf '%s\n' "$raw"
      ;;
  esac
}

render_repo_file_to() {
  local src="$1"
  local dst="$2"
  python3 - "$src" "$dst" "${HOME%/}" <<'PY'
import sys
from pathlib import Path
src, dst, home = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
raw = src.read_bytes()
if b"{{HOME}}" in raw:
    text = raw.decode("utf-8").replace("{{HOME}}", home)
    dst.write_text(text, encoding="utf-8")
else:
    dst.write_bytes(raw)
PY
}

templatize_live_file_to() {
  local src="$1"
  local dst="$2"
  python3 - "$src" "$dst" "${HOME%/}" <<'PY'
import sys
from pathlib import Path
src, dst, home = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
raw = src.read_bytes()
home_b = home.encode("utf-8")
if home_b and home_b in raw:
    text = raw.decode("utf-8").replace(home, "{{HOME}}")
    dst.write_text(text, encoding="utf-8")
else:
    dst.write_bytes(raw)
PY
}
