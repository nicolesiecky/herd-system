# Herd System — 4-Panel Multi-Agent Orchestration & Studio Control Plane

Central Git repository tracking the portable **4-Panel Herdr Multi-Agent System**, **3-Tier Studio Second-Brain** (`.herd/` Git ledger + Obsidian Vault + Global Graphify + `codebase-memory-mcp`), **Colab G4 Project Maya GPU Overflow (`v1.1.87`)**, **Skill Verification Matrix** (`tests/`), **Cook Visual Loop** (`cook/`), and **Herd Control Plane UI** (`app/`).

## One-Command Install (Any Fresh Machine)

Bootstrap everything cleanly into your `$HOME` (portable configs, symlinks, starter `scheduler.json`, starter Obsidian Vault skeleton, `google-colab-cli`, and UI dependencies):

```bash
curl -fsSL https://raw.githubusercontent.com/nicolesiecky/herd-system/main/install.sh | bash
```

Or from a local checkout:

```bash
git clone https://github.com/nicolesiecky/herd-system.git
cd herd-system
bash install.sh
```

Useful installer flags: `--no-colab` (skip `uv tool install google-colab-cli`), `--skip-app-deps`, `--skip-vault-init`, `--dry-run`.

## One-Prompt Agent Setup

Copy and paste this single prompt into Antigravity, Claude Code, or Codex CLI on a fresh machine to install and verify automatically:

> Clone `https://github.com/nicolesiecky/herd-system.git` into `~/.local/share/herd-system` (if not already present), run `bash install.sh`, verify `bash system/check-parity.sh` reports `PARITY CHECK OK`, run `npm run app:build` and `npm test`, verify `herd-ctl usage` and `herd-ctl colab presets`, and report any missing interactive credentials (`colab` OAuth, `gh auth`, or Herdr CLI) clearly without creating any billable cloud VMs.

## Repository Layout

- `install.sh` — Universal one-command bootstrapper (`$HOME`-portable, non-destructive backups + starter Vault/scheduler init).
- `system/` — Canonical configs, Herdr templates/layouts/mods, Codex reviewer profiles, global `AGENTS.md`, Colab G4 adapter (`system/colab-maya/`), starter Obsidian Vault (`system/vault-starter/`), and all `herd-*` skills (`system/check-parity.sh` enforces 0 drift with `$HOME`).
- `.herd/` — Coordination ledger (`BRIEF.md`, `PLAN.md`, `STATE.md`, `LOCKS.md`, `MEMORY.md`, `arch/`, `tasks/`, `reviews/`).
- `app/` — Vite + React + TypeScript control plane & showcase UI (`--demo` portable showcase mode or live local Obsidian Vault + Graphify snapshot).
- `tests/` — Verification suites covering CLI/locking/Colab/installer/privacy (`tests/system/`), Obsidian/Graphify/MCP (`tests/obsidian-vault/`), 4-panel coordination (`tests/agents/`), and isolated/pairwise/combined design & browser gates (`tests/skills/`).
- `cook/` — Visual brief, shot list, round ledger, Inspo references (`cook/refs/`), and sanitized showcase stills (`cook/stills/r07/`).

## 4-Panel Model Lineup & Failover

- **Panel 1 (`orchestrator`)**: **Neon** (`gemini-pro-orchestrator-neon`) — plans & routes dispatches, executes core builds/tests via internal Hydrogen, never self-approves.
- **Panel 2 (`architect`)**: **Gemini 4 Carbon (High)** (`gemini-4-carbon-high`) — architecture, security & independent plan audits (`SOLID` / `REVISE_PLAN`).
- **Panel 3 (`executor`)**: **Gemini 4 Hydrogen (XHigh)** (`gemini-4-hydrogen-xhigh`) — disjoint unit tests, docs, scripts & `/herd-intake` user facts.
- **Panel 4 (`reviewer`)**: **Claude Sonnet 5.5 (High)** (`--ultra`: **Claude Opus 5.5 (High)**), with native Gemini (`--backend gemini`), Codex (`--backend codex`), and optional **Colab G4 Project Maya** (`--backend colab`) overflow.

## Colab G4 Multi-Model Overflow (`herd-ctl colab`)

Optional pinned `mw00/project-maya` **`v1.1.87`** (`56b14788730f721534d3f7652aadf01062c7a63d`) adapter for Google Colab G4 (`NVIDIA RTX PRO 6000 Blackwell`, `95.6 GiB VRAM`, `176 GiB RAM`, `~10.05 CU/hr`):

- **Presets (`herd-ctl colab presets`)**: `minimax-xs` (93 GB, Vision, `par=4`), `minimax-s` (122 GB, Vision, `par=4`), `glm53-flash-m` (116 GB, `par=4`), `glm53-flash-m-derisked` (`--uncensored`), `glm53-flash-l` (156.3 GB, 99.2% FP8 accuracy, `par=4`), `glm53-744b` (170 GB 744B MoE, `par=1`).
- **Security & cost guardrails**: Never auto-starts billable VMs; generates per-session Bearer API keys (`0600` `~/.config/herd/colab-maya/<session>.json`), binds strict loopback `127.0.0.1:18100 -> 127.0.0.1:8090`, avoids Colab reserved port `8080`, tracks scoped PIDs, and runs an automatic `--idle-mins` shutdown watchdog.

```bash
herd-ctl colab start --preset glm53-flash-l --parallel 4 --idle-mins 30
eval "$(herd-ctl colab env --client claude --reveal)"
herd-ctl dispatch-review --backend colab --scope "Review uncommitted diff"
herd-ctl colab stop --stop-vm
```

## Quick Verification

```bash
npm run system:parity
npm run app:build   # prebuild generates snapshot cleanly on any host
npm test
```
