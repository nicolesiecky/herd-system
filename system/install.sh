#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST="$ROOT_DIR/manifest.txt"
# shellcheck source=lib/manifest-common.sh
source "$ROOT_DIR/lib/manifest-common.sh"

INSTALL_COLAB=1
DO_BACKUP=1
INIT_VAULT=1
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --no-colab) INSTALL_COLAB=0; shift ;;
    --no-backup) DO_BACKUP=0; shift ;;
    --skip-vault-init) INIT_VAULT=0; shift ;;
    --dry-run|--check) DRY_RUN=1; shift ;;
    --yes|-y) shift ;;
    -h|--help)
      echo "Usage: $0 [--yes] [--no-colab] [--no-backup] [--skip-vault-init] [--dry-run]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

BACKUP_DIR="$HOME/.config/herd/backups/$(date -u +%Y%m%dT%H%M%SZ)"
TMP_RENDER="$(mktemp -d)"
trap 'rm -rf "$TMP_RENDER"' EXIT

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[herd-install] Dry-run validation for HOME=$HOME"
fi

while IFS='|' read -r kind repo_rel raw_live; do
  [[ -z "$kind" || "$kind" == \#* ]] && continue
  src="$ROOT_DIR/$repo_rel"
  live_path="$(resolve_live_path "$raw_live")"

  if [ "$DRY_RUN" -eq 1 ]; then
    echo "  [$kind] $src -> $live_path"
    continue
  fi

  if [ "$kind" == "dir" ]; then
    mkdir -p "$live_path"
    rsync -a --delete --exclude='__pycache__/' --exclude='*.pyc' "$src/" "$live_path/"
  elif [ "$kind" == "file" ]; then
    mkdir -p "$(dirname "$live_path")"
    rendered="$TMP_RENDER/$(basename "$src").tmp"
    render_repo_file_to "$src" "$rendered"
    if [ "$DO_BACKUP" -eq 1 ] && [ -f "$live_path" ] && ! cmp -s "$rendered" "$live_path"; then
      bdest="$BACKUP_DIR/$repo_rel"
      mkdir -p "$(dirname "$bdest")"
      cp -p "$live_path" "$bdest"
    fi
    cp -p "$rendered" "$live_path"
  else
    echo "Unknown manifest kind: $kind" >&2
    exit 1
  fi
done < "$MANIFEST"

if [ "$DRY_RUN" -eq 1 ]; then
  exit 0
fi

mkdir -p "$HOME/.local/bin" "$HOME/.gemini/config/skills" "$HOME/.codex/skills"
rm -f "$HOME/.config/herdr-core/templates/argon-architect.md"
chmod +x "$HOME/.agents/skills/herd-orchestrator/scripts/herd-ctl"
chmod +x "$HOME/.local/share/herd/colab-maya/"*.sh "$HOME/.local/share/herd/colab-maya/colab_maya.py"

ln -sfn "$HOME/.agents/skills/herd-orchestrator/scripts/herd-ctl" "$HOME/.local/bin/herd-ctl"
ln -sfn "$HOME/.local/share/herd/colab-maya/launch-client.sh" "$HOME/.local/bin/herd-colab-launch"

for s in herd-orchestrator herd-architect herd-executor herd-reviewer herd-intake herd-new; do
  ln -sfn "$HOME/.agents/skills/$s" "$HOME/.gemini/config/skills/$s"
  ln -sfn "$HOME/.agents/skills/$s" "$HOME/.codex/skills/$s"
done

# Non-destructive starter scheduler.json seeding (uses herd-ctl DEFAULT_POLICY directly)
SCHED_CFG="$HOME/.config/herd/scheduler.json"
if [ ! -f "$SCHED_CFG" ]; then
  python3 - "$HOME/.agents/skills/herd-orchestrator/scripts/herd-ctl" "$SCHED_CFG" <<'PY'
import importlib.machinery, importlib.util, pathlib, sys
hc_path, cfg_path = sys.argv[1], pathlib.Path(sys.argv[2])
loader = importlib.machinery.SourceFileLoader("herd_ctl_mod", hc_path)
spec = importlib.util.spec_from_loader("herd_ctl_mod", loader)
mod = importlib.util.module_from_spec(spec)
loader.exec_module(mod)
mod.save_scheduler_config(cfg_path, mod.load_scheduler_config(cfg_path))
PY
fi

# Non-destructive starter Obsidian Studio Vault skeleton if absent on fresh machines
VAULT_DIR="$HOME/Documents/Obsidian Vault"
if [ "$INIT_VAULT" -eq 1 ] && [ ! -f "$VAULT_DIR/00 - Studio HQ.md" ] && [ -d "$ROOT_DIR/vault-starter" ]; then
  mkdir -p "$VAULT_DIR"
  rsync -a --ignore-existing --exclude='.gitkeep' "$ROOT_DIR/vault-starter/" "$VAULT_DIR/"
  mkdir -p "$VAULT_DIR/02 - Projects" "$VAULT_DIR/03 - Playbooks & Lessons/Entries" "$VAULT_DIR/99 - Code Graphs"
fi

python3 -m py_compile "$HOME/.agents/skills/herd-orchestrator/scripts/herd-ctl"
python3 -m compileall -q "$HOME/.agents/skills/herd-orchestrator/scripts/herd_lib"
python3 -m py_compile "$HOME/.local/share/herd/colab-maya/colab_maya.py"

if [ "$INSTALL_COLAB" -eq 1 ] && ! command -v colab >/dev/null 2>&1 && [ ! -x "$HOME/.local/bin/colab" ]; then
  if command -v uv >/dev/null 2>&1; then
    echo "[herd-install] Installing optional google-colab-cli via uv..."
    uv tool install google-colab-cli || echo "[herd-install] Warning: google-colab-cli install skipped (run 'uv tool install google-colab-cli' manually)." >&2
  fi
fi

echo "Installed Herd system from $ROOT_DIR into $HOME and verified py_compile."
echo "Toolchain check:"
for bin in python3 git node npm rsync uv hc agy claude codex colab codebase-memory-mcp; do
  if command -v "$bin" >/dev/null 2>&1 || [ -x "$HOME/.local/bin/$bin" ]; then
    printf "  [ok]      %s\n" "$bin"
  else
    printf "  [missing] %s\n" "$bin"
  fi
done
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "Note: add '$HOME/.local/bin' to your shell PATH (e.g. export PATH=\"\$HOME/.local/bin:\$PATH\")." ;;
esac
