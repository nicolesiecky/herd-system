# Independent Plan Review (`REQ-001`)

- **Request**: `REQ-001` (`plan-review`)
- **Reviewer**: Panel 2 — Architect (`Gemini 4 Argon`)
- **Target**: `.herd/PLAN.md` & `.herd/BRIEF.md`
- **Workspace**: `.`
- **Reviewed At**: 2026-11-19 14:24 CET
- **Verdict**: `SOLID`

---

## 1. Problem Alignment & Phase Architecture

`.herd/PLAN.md:1-19` directly addresses all five success criteria and constraints in `.herd/BRIEF.md:5-14` without scope bloat:

1. **System Parity & Self-Hosting (`BRIEF.md:6` <-> `PLAN.md:3`)**:
   - `system/check-parity.sh:1-37` enforces exact directory/file parity against `system/manifest.txt`, checking both existence (`MISSING_DIR` / `MISSING_FILE`) and content diffs (`diff -rq` / `diff -u`), with final parity re-verification scheduled in Phase 5 (`PLAN.md:19`).
2. **4-Panel Live Execution & Role-Tagged Audit Trail (`BRIEF.md:7` <-> `PLAN.md:3-19`)**:
   - `system/skills/herd-orchestrator/scripts/herd-ctl:593-676` enforces role-scoped staging and writes structured Git trailers (`Herd-Role`, `Herd-Agent`, `Herd-Task`, `Herd-Verdict`).
   - Current repository history already records `8407ac2` and `be1286e` (`orchestrator`) via `herd-ctl git-history`.
3. **Executable Test Coverage (`BRIEF.md:8` <-> `PLAN.md:9-11,14,17`)**:
   - All target suites (`tests/system/`, `tests/obsidian-vault/`, `tests/agents/`, isolated & pairwise `tests/skills/*`, `tests/skills/all-skills-combined/`, and master `tests/run-all.mjs`) are explicitly partitioned across Phase 3 (`executor`) and Phase 4 (`neon-internal`), culminating in a 100% pass gate (`PLAN.md:17`).
4. **Real-Data Control Plane & Visual Design Loop (`BRIEF.md:9` <-> `PLAN.md:13-15,18`)**:
   - Grounded in live `inspo` MCP queries, `app/scripts/generate-data.mjs` real telemetry/Obsidian data extraction, multi-viewport Chromium stills (`1440x900`, `1024x768`, `390x844`), and `cook` + `impeccable` + `design-taste-frontend` iteration.
5. **Obsidian Vault & Graphify Sync + Neutral Review Gate (`BRIEF.md:10,13` <-> `PLAN.md:17-19`)**:
   - Vault export (`--with-graph --html`), Chromium `graph.html` verification, MAX review loop (`REV-001+`) targeting `APPROVE` and **Design Score >= 9.0 / 10**, and final `--ultra` confirmation satisfy the anti-self-approval invariant.

---

## 2. Work Partitioning & Lock Disjointness Audit

Checked `specs_overlap` (`system/skills/herd-orchestrator/scripts/herd-ctl:394-427`) and `herd_flock` / `find_lock_conflicts` (`herd-ctl:470-497`, `1715-1742`, `1923-1965`).

| Owner | Task / Phase | Locked Paths / Scope | Overlap Risk |
|---|---|---|---|
| `architect` (Panel 2) | `REQ-001` (`PLAN-REVIEW-001.md`), `REQ-002` (`DB-SECURITY-002.md`) | `.herd/arch/*`, `.herd/MEMORY.md` (read-only audit of `herd-ctl` and `app/scripts/generate-data.mjs`) | Disjoint from code/tests; `git-record --role architect` restricts auto-staging to `.herd/arch` and `.herd/MEMORY.md` (`herd-ctl:620-621`) |
| `executor` (Panel 3) | `TASK-001` | `tests/system` | Disjoint from Phase 4 and other executor tasks |
| `executor` (Panel 3) | `TASK-002` | `tests/obsidian-vault` | Disjoint from Phase 4 and other executor tasks |
| `executor` (Panel 3) | `TASK-003` | `tests/skills/impeccable`, `tests/skills/design-taste-frontend`, `tests/skills/inspo`, `tests/skills/cook`, `tests/skills/impeccable+taste`, `tests/skills/impeccable+inspo`, `tests/skills/impeccable+cook`, `tests/skills/taste+inspo+cook` | Disjoint from `tests/skills/all-skills-combined` |
| `neon-internal` (Panel 1) | Phase 4 | `app`, `cook`, `tests/skills/all-skills-combined` (+ `tests/agents`, `tests/run-all.mjs` — see Recommendation 3) | Disjoint from `TASK-001`, `TASK-002`, `TASK-003` |
| `reviewer` (Panel 4) | Phase 5 (`REV-001+`, `--ultra`) | `.herd/reviews/*`, `.herd/MEMORY.md` | Read-only on app/tests; staging guard (`herd-ctl:640-649`) blocks non-review commits |

- **`.herd/LOCKS.md` verification**: Currently empty (`0` active locks), ready for `herd-ctl lock acquire` / `herd-ctl dispatch-executor`.
- **Note on `specs_overlap`**: `tests/skills/*` directory-level paths above do not share a common prefix with `tests/skills/all-skills-combined` (`herd-ctl:405-408`), so `find_lock_conflicts` permits parallel or sequential execution without false conflict or real overlap.

---

## 3. Security, Concurrency & Failure-Mode Analysis

- **`$HOME` Safety Guards (`BRIEF.md:14`)**:
  - `is_home_dir` (`herd-ctl:150-151`) blocks `git_repo_top` (`herd-ctl:507-516`), `init_project` auto-`git init` (`herd-ctl:552-553`), `cmd_git_record` (`herd-ctl:595-596`), and `resolve_project_root` (`herd-ctl:2460-2461`) when invoked directly on `$HOME`.
- **Reviewer Isolation (`herd-ctl:640-650`)**:
  - `cmd_git_record` rejects any staged path outside `.herd/reviews/` or `.herd/MEMORY.md` when `--role reviewer` is used, preventing accidental source modifications by Panel 4.
- **Lock & Scheduler Concurrency (`herd-ctl:470-480`, `924-934`, `465-467`, `956-960`)**:
  - Both `.herd/LOCKS.md` and `scheduler.json` serialize concurrent writers via `fcntl.flock(..., LOCK_EX)` over dedicated `.flock` files and write via `.tmp` + `Path.replace` atomic rename.
- **Synchronous Dispatch & Timeout Handling (`herd-ctl:1789-1818`, `2177-2212`)**:
  - `--wait` passes `--timeout` to `hc send` / `hc wait` with a `+60s` outer subprocess margin (`herd-ctl:1814`, `2209`) and instructs peers not to call `hc send` mid-wait (`.herd/MEMORY.md:4`), preventing deadlocks and double-messaging.
  - `dispatch_review_impl` (`herd-ctl:2177-2212`) safely falls back to spawning `codex-reviewer-ultra` when `--ultra` is requested and Panel 4 is not already an ULTRA session.

---

## 4. Operational Guardrails & Recommendations for Execution

1. **Isolate Obsidian Vault & Global Graphify during `/tmp` `git-record` tests (`TASK-001`)**:
   - `cmd_git_record` automatically invokes `memory_sync_project(repo_top, with_graph=False, quiet=True)` unless `--no-memory-sync` is passed (`herd-ctl:671-675`), and `resolve_obsidian_vault` checks `HERD_OBSIDIAN_VAULT` before falling back to `~/.config/obsidian/obsidian.json` (`herd-ctl:2434-2451`).
   - **Action**: In `tests/system/` (`/tmp` repos), pass `--no-memory-sync` or set `HERD_OBSIDIAN_VAULT` to a `/tmp/...` vault directory so test runs do not create stray project hubs under the live Studio Vault or pollute `00 - Studio HQ.md`.
2. **Preserve `~/.codex/config.toml` parity during `/tmp` tests**:
   - Calling `dispatch-review --ultra` or `bootstrap` on a `/tmp` test folder invokes `ensure_codex_trusted` (`herd-ctl:2240-2260`), which appends `[projects."/tmp/..."]` to `~/.codex/config.toml`.
   - **Action**: Avoid running `ensure_codex_trusted` against the live `~/.codex/config.toml` in automated `/tmp` tests (or snapshot/restore it), keeping `bash system/check-parity.sh` clean at Phase 5.
3. **Include `tests/agents` and `tests/run-all.mjs` in Neon's Phase 4 Lock**:
   - `.herd/PLAN.md:12` lists `app,cook,tests/skills/all-skills-combined` for the `neon-internal` lock, while line 14 also assigns `tests/agents/` and `tests/run-all.mjs` to Phase 4.
   - **Action**: Acquire the Phase 4 `neon-internal` lock on `app,cook,tests/skills/all-skills-combined,tests/agents,tests/run-all.mjs` so lock records accurately match all Phase 4 edited paths.
4. **Sequence `DB-SECURITY-002.md` after `app/scripts/generate-data.mjs` exists**:
   - Note that `.herd/PLAN.md:7` schedules `DB-SECURITY-002.md` on `herd-ctl` and `app/scripts/generate-data.mjs`; `app/scripts/generate-data.mjs` is created in Phase 4 (`PLAN.md:14`), so Argon's audit of `generate-data.mjs` should run once Neon creates it (or in two passes: `herd-ctl` now, `generate-data.mjs` once written).
