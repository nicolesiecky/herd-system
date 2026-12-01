# Standalone Task (`TASK-001`)

- **Owner**: `executor` (Panel 3 — Gemini 4 Hydrogen)
- **Workspace**: `.`
- **Allowed Files / Scope**: `tests/system`
- **Assigned At**: 2026-11-19 14:29:42 CET

## Objective
Create a comprehensive automated Node integration test suite in tests/system/test-herd-system.mjs covering: (1) herd-ctl CLI commands & py_compile, (2) atomic lock acquire/overlap-block/release concurrency in an isolated /tmp git repo, (3) git-record role enforcement (reviewer blocked from staging app code) & git-history trailers using --no-memory-sync or HERD_OBSIDIAN_VAULT=/tmp/... so live Vault stays untouched, (4) worktree create/list/remove in /tmp, (5) herd-ctl usage --json & queue/schedule round-robin dry-run using isolated --config /tmp/.../scheduler.json, (6) bash system/check-parity.sh verifying live configs match system/ (do NOT run bootstrap/ensure_codex_trusted against live ~/.codex/config.toml), (7) $HOME safety guards on init/git-record/memory/graph-obsidian. Output a concise JSON summary {suite, passed, failed, total, checks} to stdout (plus write tests/system/latest-result.json) and exit non-zero on any failure. Run node tests/system/test-herd-system.mjs and confirm 100% pass, commit via herd-ctl git-record --cwd . --role executor --task TASK-001 --files tests/system --summary "add comprehensive herd-system CLI, lock, git, worktree and parity tests", and release lock TASK-001.

## Mandatory Guardrails
1. Activate skill `herd-executor`.
2. Run `herd-ctl lock check --cwd . --owner executor --files tests/system` before editing.
3. Touch ONLY the Allowed Files above. If this task overlaps Neon's active work, STOP immediately.
4. Run relevant tests/checks for your changes.
5. Record changes in Git via `herd-ctl git-record --cwd . --role executor --task TASK-001 --files tests/system --summary "..."`.
6. Release lock (`herd-ctl lock release --cwd . --task TASK-001`) and report via `hc send`.
