#!/usr/bin/env bash
# Universal one-command Herd System installer & configurator.
# Works from an existing clone (`bash install.sh`) or directly via:
#   curl -fsSL https://raw.githubusercontent.com/nicolesiecky/herd-system/main/install.sh | bash
set -euo pipefail

main() {
  local repo_url="${HERD_REPO_URL:-https://github.com/nicolesiecky/herd-system.git}"
  local install_dir="${HERD_INSTALL_DIR:-$HOME/.local/share/herd-system}"
  local skip_app_deps=0
  local dry_run=0
  local pass_args=()

  while [ $# -gt 0 ]; do
    case "$1" in
      --skip-app-deps) skip_app_deps=1; shift ;;
      --dir)
        [ $# -ge 2 ] || { echo "Missing directory for --dir" >&2; exit 2; }
        install_dir="$2"; shift 2
        ;;
      --dry-run|--check)
        dry_run=1
        pass_args+=("$1"); shift
        ;;
      --no-colab|--no-backup|--skip-vault-init|--yes|-y)
        pass_args+=("$1"); shift
        ;;
      -h|--help)
        echo "Usage: $0 [--yes] [--dir <path>] [--no-colab] [--skip-app-deps] [--skip-vault-init] [--dry-run]"
        exit 0
        ;;
      *)
        echo "Unknown option: $1" >&2
        exit 2
        ;;
    esac
  done

  local script_source="${BASH_SOURCE[0]-}"
  local repo_root=""
  if [ -n "$script_source" ] && [ -f "$script_source" ]; then
    local candidate
    candidate="$(cd "$(dirname "$script_source")" && pwd)"
    if [ -f "$candidate/system/manifest.txt" ] && [ -f "$candidate/system/install.sh" ]; then
      repo_root="$candidate"
    fi
  fi

  if [ -z "$repo_root" ]; then
    if ! command -v git >/dev/null 2>&1; then
      echo "Error: git is required when bootstrapping remotely." >&2
      exit 1
    fi
    if [ "$dry_run" -eq 1 ] && [ ! -f "$install_dir/system/install.sh" ]; then
      echo "[herd-bootstrap] [dry-run] Would clone $repo_url -> $install_dir and run system/install.sh --dry-run"
      return 0
    fi
    if [ -d "$install_dir/.git" ]; then
      if [ "$dry_run" -eq 1 ]; then
        echo "[herd-bootstrap] [dry-run] Would pull fast-forward updates in $install_dir"
      else
        echo "[herd-bootstrap] Existing checkout found at $install_dir; pulling fast-forward updates..."
        git -C "$install_dir" pull --ff-only < /dev/null || echo "[herd-bootstrap] Warning: could not pull fast-forward; continuing with current checkout." >&2
      fi
    elif [ -d "$install_dir" ] && [ -f "$install_dir/system/install.sh" ] && [ "$dry_run" -eq 1 ]; then
      echo "[herd-bootstrap] [dry-run] Would use pre-existing non-git checkout at $install_dir"
    else
      mkdir -p "$(dirname "$install_dir")"
      echo "[herd-bootstrap] Cloning $repo_url -> $install_dir..."
      git clone --depth 1 "$repo_url" "$install_dir" < /dev/null
    fi
    repo_root="$install_dir"
  fi

  echo "[herd-bootstrap] Installing Herd system configs & skills from $repo_root..."
  bash "$repo_root/system/install.sh" --yes ${pass_args[@]+"${pass_args[@]}"} < /dev/null

  if [ "$dry_run" -eq 1 ]; then
    if [ "$skip_app_deps" -eq 0 ] && [ -f "$repo_root/app/package.json" ] && [ ! -d "$repo_root/app/node_modules" ]; then
      echo "[herd-bootstrap] [dry-run] Would install UI dependencies via npm --prefix $repo_root/app ci"
    fi
    echo "[herd-bootstrap] [dry-run] Skipping live parity check and state mutations."
    return 0
  fi

  if [ "$skip_app_deps" -eq 0 ] && [ -f "$repo_root/app/package.json" ] && command -v npm >/dev/null 2>&1; then
    if [ ! -d "$repo_root/app/node_modules" ]; then
      echo "[herd-bootstrap] Installing Control Plane UI dependencies (app/node_modules)..."
      npm --prefix "$repo_root/app" ci --no-audit --no-fund < /dev/null
    fi
  fi

  echo "[herd-bootstrap] Verifying live parity..."
  bash "$repo_root/system/check-parity.sh" < /dev/null

  echo ""
  echo "Herd System installed successfully."
  echo "Next steps:"
  echo "  1. Ensure ~/.local/bin is in PATH and verify: herd-ctl usage"
  echo "  2. Spawn a 4-panel workspace in any project: /herd-new  (or: herd-ctl bootstrap --space my-project --folder .)"
  echo "  3. Optional Colab G4 overflow: colab new --help  &&  herd-ctl colab presets"
}

main "$@"
