---
name: herd-new
description: >-
  Spawns a new 2x2 4-panel Herdr Space (Neon Orchestrator, Gemini 4 Carbon
  Architect, Hydrogen Executor, Claude Sonnet/Opus 5.5 Reviewer) with Git +
  .herd/ initialized and optional Git worktree + scheduler registration. Trigger
  via /herd-new or $herd-new when starting work in any project folder or branch.
---

# Herd New Space Launcher (`/herd-new`)

Quickly launches the standardized 4-panel Herd 2×2 workspace in Herdr (`Neon`, `Carbon High`, `Hydrogen XHigh`, `Claude Sonnet 5.5 High` / `Opus 5.5`) for any project folder or Git worktree without manual panel splitting.

## Usage Patterns

Parse what the user passed after `/herd-new` (or ask one concise clarifying line if path is unclear):

1. **Standard project Space** (default folder: current project `$PWD`):
   ```sh
   herd-ctl bootstrap --space "<name>" --folder "<dir>"
   ```
2. **Git Worktree Space** (isolated branch checkout under `~/.herdr/worktrees/`):
   ```sh
   herd-ctl worktree new "<branch>" --cwd "<repo_dir>"
   ```
3. **High-rigor security / DB / release Space** (`Claude Opus 5.5 High` in Panel 4; pass `--reviewer-backend codex` for Codex Terra):
   ```sh
   herd-ctl bootstrap --space "<name>" --folder "<dir>" --ultra
   ```
4. **Register project in the Usage-Paced Round-Robin Queue** (optional if user wants automated multi-project rotation):
   ```sh
   herd-ctl queue project-add "<name>" "<dir>" --slice-hours 2 --space "<name>"
   ```

## What Happens Automatically

1. Initializes Git (`git init -b main` if not already a repo and NOT `$HOME`) and `.herd/` (`BRIEF.md`, `PLAN.md`, `STATE.md`, `LOCKS.md`, `MEMORY.md`, `arch/`, `tasks/`, `reviews/`, `intake/`, `.gitignore`).
2. Creates a 2×2 Herdr Space:
   - **Panel 1 (Top-Left)**: `agy --model gemini-pro-orchestrator-neon` (`herd.role=orchestrator`)
   - **Panel 2 (Top-Right)**: `agy --model gemini-4-carbon-high --mode auto` (`herd.role=architect`)
   - **Panel 3 (Bottom-Left)**: `agy --model gemini-4-hydrogen-xhigh --mode auto` (`herd.role=executor`)
   - **Panel 4 (Bottom-Right)**: `agy --model claude-sonnet-5-5-high --mode auto` (or `claude-opus-5-5-high` with `--ultra`; optional `--reviewer-backend codex|gemini`) (`herd.role=reviewer`)
3. Focuses Panel 1 (Neon) and prints `herd-ctl status`.

## Shortcut Tip
The user can also press **`Ctrl+Shift+H`** anywhere in Herdr (or click **`+ Herd Space`** in the bottom bar) to open the native Herdr launcher dialog.
