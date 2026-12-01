# Herd Shared Memory

## 1. System Architecture & Plumbing Rules
- Synchronous `herd-ctl` dispatches (`--wait`) instruct peers NOT to call `hc send` mid-wait; caller collects output files and screen summaries cleanly upon completion.
- All 4 panels run cleanly via Antigravity CLI `--mode auto` (`Neon`, `Gemini 4 Carbon (High)`, `Gemini 4 Hydrogen (XHigh)`, `Claude Sonnet 5.5 (High)` default / `Claude Opus 5.5 (High)` `--ultra`); Codex (`-p reviewer` / `reviewer-ultra`, trusted in `~/.codex/config.toml`) remains an optional backend via `--reviewer-backend codex`.
- Usage pacing in `herd-ctl` is provider-aware: Codex quota limits block/pace only when `policy.reviewer_backend == "codex"`, keeping Antigravity `GREEN` with informational notes when Codex is at 100% and inactive.
- Keep live `$HOME` Herd configs and `./system/` synchronized (`bash system/check-parity.sh`, using `$HOME` + `{{HOME}}` templating so zero host paths exist in Git).
- Colab G4 overflow (`system/colab-maya/`, `herd-ctl colab`) pins `mw00/project-maya` `v1.1.87` (`56b14788730f721534d3f7652aadf01062c7a63d`), protects loopback `:18100` with `0600` Bearer keys, fails closed offline in `dispatch-review --backend colab`, and auto-stops VMs via `--idle-mins` watchdog.

## 2. Verified Visual & Design Invariants
- _(Populated after `inspo` MCP discovery and Cook Round 1)_

## 3. Architecture & Review Lessons
- **PLAN-REVIEW-001 (`SOLID`)**:
  - In `/tmp` system tests calling `herd-ctl git-record`, always pass `--no-memory-sync` or set `HERD_OBSIDIAN_VAULT` to a temp directory so test commits never write stray hubs into the live Obsidian Studio Vault.
  - Keep `~/.codex/config.toml` untouched by `/tmp` paths (`ensure_codex_trusted`) so `bash system/check-parity.sh` stays 100% clean.
  - Neon's Phase 4 `neon-internal` lock should cover `app,cook,tests/skills/all-skills-combined,tests/agents,tests/run-all.mjs`.
- **DB-SECURITY-002 (`SOLID`)**:
  - `herd-ctl` uses `shell=False` argument lists, `--` option terminators on `git add`/`git status`, atomic `.tmp` + `Path.replace` writes guarded by `fcntl.flock`, `$HOME` containment checks, and fail-closed reviewer staging rules.
  - Low-priority hardening note: `sanitize_project_name` / `branch_slug` should explicitly reject `"."` and `".."` in a future cleanup.
  - Phase 4 `app/scripts/generate-data.mjs` contract: read-only ingestion, strict telemetry field allowlist (never dump `process.env` or auth files into client JSON), `shell: false` `execFileSync` calls only, and zero unsanitized `dangerouslySetInnerHTML` in `app/`.
- **ADR-003 (`SOLID` — Carbon High Post-Migration Architecture Review)**:
  - Provider-scoped pacing invariant: inactive backend limits (`codex` when `policy.reviewer_backend != "codex"`) surface in `usage.notes` only and never trigger `PACE` or `HOLD_UNTIL_RESET` on Antigravity panels.
  - Live-panel review escalation invariant: `dispatch-review` / `--ultra` inspects the live Panel 4 terminal (`claude` -> `claude-reviewer-opus`, `codex` -> `codex-reviewer-ultra`) without labeling ephemeral `--ultra` workers as `herd.role=reviewer`, and `ensure_codex_trusted` runs strictly on Codex paths.
  - Future low-priority refinements: reap ephemeral `hc run --bg` `--ultra` workers after `hc wait`, stamp `Herd-Agent` from live terminal labels on non-default backends, and require `status.app in ("antigravity", "codex")` in `schedule tick`.
