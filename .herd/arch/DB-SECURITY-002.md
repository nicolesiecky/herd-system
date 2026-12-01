# Database & Security Deep Audit (`REQ-002`)

- **Request**: `REQ-002` (`db-security`)
- **Auditor**: Panel 2 — Architect (`Gemini 4 Argon`)
- **Primary Target**: `system/skills/herd-orchestrator/scripts/herd-ctl` (plus Phase 4 security blueprint for `app/scripts/generate-data.mjs`, which does not yet exist at review time)
- **Workspace**: `.`
- **Audited At**: 2026-11-19 14:27 CET
- **Verdict**: `SOLID`

---

## 1. Subprocess & Command Injection Audit

Inspected all external process invocations across `system/skills/herd-orchestrator/scripts/herd-ctl`:

- **Shell-free argument vectors (`herd-ctl:154-171`, `520-523`)**:
  - `run_cmd` invokes `subprocess.run(args, ...)` with explicit argument lists and default `shell=False`, preventing shell metacharacter interpretation.
  - `git_dirty_paths` passes `-z --untracked-files=all` and `--` before `scope_paths`, safely parsing NUL-delimited filenames (including rename/copy source skipping on lines `538-539`) without shell expansion or quote mangling.
- **Git option injection protection (`herd-ctl:522`, `655`, `668`)**:
  - `cmd_git_record` passes `--` before `files_to_stage` on `git add --` (`herd-ctl:655`), preventing filenames starting with `-` from being interpreted as flags.
  - Commit messages and trailers are passed as discrete `-m` arguments (`herd-ctl:668`), avoiding shell interpolation.
- **JSON & CLI flag safety (`herd-ctl:2325-2361`, `3138-3142`)**:
  - `bootstrap_space` serializes payloads to `herdr-app do` via `json.dumps(...)` inside a list argument.
  - `cmd_memory_recall` invokes `[gbin, "query", query, "--graph", ..., "--budget", ...]` as discrete list elements.
  - Note (Low / Defense-in-depth): In `cmd_git_record` (`herd-ctl:655`), file paths are validated against `repo_top` via `relative_to`; in `cmd_memory_recall` (`herd-ctl:3139`), if a user passes a query starting with `-` to `graphify query`, Click/argparse could parse it as an option unless `--` is inserted after `"query"` or queries are validated—acceptable in trusted local operator usage, worth hardening when updating `herd-ctl`.

---

## 2. Authorization, Role Isolation & Sandbox Boundaries

- **Repository containment (`herd-ctl:605-616`)**:
  - Explicit `--files` entries passed to `cmd_git_record` are resolved and checked via `abs_p.relative_to(repo_top)`; any path escaping `repo_top` raises `HerdError(..., code=2)`.
- **Reviewer staging invariant (`herd-ctl:640-650`)**:
  - When `role == "reviewer"`, every staged path (including explicit `--files`) must match `f"{herd_rel_prefix}/reviews/"` or `f"{herd_rel_prefix}/MEMORY.md"`. Staging application code, tests, or config files fails closed with exit code `2`.
- **Role & lock owner allowlisting (`herd-ctl:229-234`, `3358`, `3364`, `3373`, `3387`, `3625`)**:
  - `normalize_role` restricts roles to `ROLE_ALIASES`.
  - Lock subcommands enforce `choices=["neon-internal", "executor", "architect"]` at parser level (`herd-ctl:3358,3364,3373`).
  - `dispatch-architect` restricts `kind` to `["plan-review", "arch", "db-security", "hard-bug"]`, and `memory learn` restricts `--kind` to `["lesson", "adr", "security", "intake"]`.
- **Codex Reviewer Sandbox Contract (`herd-ctl:2302-2314`, `system/codex/reviewer.config.toml:1-4`, `system/codex/reviewer-ultra.config.toml:1-4`)**:
  - Panel 4 Codex launches with `-a never -s workspace-write` and explicit `--add-dir` scoped solely to the resolved Obsidian Vault when present, matching `reviewer.config.toml` and `reviewer-ultra.config.toml`.

---

## 3. Concurrency, File Locking & Atomic Persistence Audit

- **Lock Table Serialization (`herd-ctl:455-480`, `1701-1763`, `1942-1965`, `2034-2053`)**:
  - Every mutating lock operation (`lock acquire`, `lock release`, `dispatch-executor`, `dispatch-intake`) acquires an exclusive `fcntl.flock(..., LOCK_EX)` on `.herd/.locks.flock`, reads `.herd/LOCKS.md`, verifies `find_lock_conflicts`, and writes atomically via `.locks.md.tmp` -> `tmp.replace(locks_path)`.
  - `herd-ctl lock check` (`herd-ctl:1701-1703`) reads under `herd_flock`, preventing torn reads during concurrent `.tmp` replacement.
  - Note on `dispatch-executor` / `dispatch-intake`: `dispatch_executor_impl` acquires the lock BEFORE writing `.herd/tasks/{task_id}.md` and sending to `executor`, ensuring concurrent dispatches cannot race on overlapping paths.
- **Glob & Path Overlap Detection (`herd-ctl:340-428`, `482-498`)**:
  - `normalize_path_spec` resolves absolute paths relative to `root`, normalizes separators and `./` prefixes, and preserves trailing globs.
  - `specs_overlap` catches exact matches, root wildcards (`.`, `*`, `**`), directory prefix containment (`pa == pb[:len(pa)]`), and glob-vs-path / glob-vs-glob prefix overlaps (`non_glob_prefix`).
  - Edge case verified: `tests/skills/impeccable` vs `tests/skills/all-skills-combined` yields disjoint segments (`["tests", "skills", "impeccable"]` vs `["tests", "skills", "all-skills-combined"]`), avoiding false conflicts while blocking prefix collisions like `tests/skills` vs `tests/skills/cook`.
- **Scheduler Queue & Config Persistence (`herd-ctl:920-961`, `1175-1288`, `1490-1533`)**:
  - `scheduler_lock` uses `fcntl.flock(..., LOCK_EX)` on `.{cfg_path.name}.flock` across all `queue` writes and `schedule tick`.
  - `save_scheduler_config` writes JSON atomically via `.json.tmp` -> `tmp.replace(cfg_path)`.
  - In `schedule tick` (`herd-ctl:1490-1533`), `scheduler_lock` wraps usage check, dispatch selection, execution, cursor rotation, and config save so two simultaneous timer ticks cannot dispatch the same pending task twice.
- **Codex Trust TOML Updates (`herd-ctl:2240-2260`)**:
  - `ensure_codex_trusted` parses `~/.codex/config.toml` with `tomllib.loads` before and after appending `[projects.<json_quoted_path>]`, and commits atomically via `.toml.tmp` -> `tmp.replace`. No unescaped string interpolation into TOML keys.

---

## 4. Filesystem, `$HOME` & Obsidian Vault Boundary Guards

- **`$HOME` Protection (`herd-ctl:150-151`, `248-250`, `508-516`, `552-553`, `595-596`, `2460-2461`, `3090`)**:
  - `is_home_dir` prevents `git_repo_top`, `init_project` auto-`git init`, `cmd_git_record`, `resolve_project_root`, and `cmd_memory_recall` from operating on `$HOME` as a repository.
  - `path_matches_cwd` (`herd-ctl:249-250`) also returns `0` when either terminal CWD or project hint is `$HOME`, preventing accidental fallback routing to unrelated home-directory panes.
- **Vault Integrity Guards (`herd-ctl:2608-2611`, `2940-2941`)**:
  - `memory_sync_project` refuses to index the Obsidian Vault directory (or any subdirectory of it) as a Herd project (`herd-ctl:2940-2941`).
  - `run_graphify_obsidian` removes any nested `.obsidian/` directory created by `graphify export obsidian` inside `99 - Code Graphs/<proj>` (`herd-ctl:2608-2611`) so vault-level graph settings are not shadowed.
- **Markdown Table & Frontmatter Escaping (`herd-ctl:456-457`, `2505-2510`, `2836`)**:
  - `write_locks_md` escapes `|` and newlines in lock cells; `render_project_hub` uses `yaml_scalar` (`json.dumps` for strings) for YAML frontmatter and escapes `|` in commit subjects.
- **Slug Sanitization Observation (Low / Defense-in-Depth)**:
  - `branch_slug` (`herd-ctl:730-732`), `cmd_dispatch_intake` (`herd-ctl:2022`), and `sanitize_project_name` (`herd-ctl:2454-2455`) allow `.` in `[A-Za-z0-9._-]+`. In `sanitize_project_name(".")` or `".."`, `strip("-")` leaves `"."` or `".."`, which could affect path joining under `02 - Projects/` or `99 - Code Graphs/` if deliberately supplied via `--name ..`. Rejecting `.` / `..` (e.g., `if cleaned in ("", ".", ".."): cleaned = "project"`) is recommended as a low-priority hardening improvement.

---

## 5. Secrets Check & Phase 4 `app/scripts/generate-data.mjs` Security Blueprint

- **Repository Secret & MCP Audit**:
  - Inspected `system/manifest.txt:1-22` and `system/antigravity/mcp_config.json:1-20`: zero embedded API keys, bearer tokens, passwords, or private credentials are checked into `system/`.
- **Mandatory Security Contract for Phase 4 (`app/scripts/generate-data.mjs` & `app/`)**:
  Because `app/scripts/generate-data.mjs` will be created in Phase 4 (`PLAN.md:14`), Neon MUST enforce these invariants during implementation (and Argon/Codex will verify them against the finished script):
  1. **Read-Only Telemetry & Vault Ingestion**: `generate-data.mjs` may only read approved local sources (Obsidian Vault `00 - Studio HQ.md`, `02 - Projects/`, `03 - Playbooks & Lessons/`, `99 - Code Graphs/`, `.herd/`, `~/.graphify/global-graph.json` summary metrics, `herd-ctl` CLI JSON output, and `~/.local/state/omarchy/agents/usage/*.json`) and write solely to its target JSON output inside `app/`. Never mutate Vault files or `.herd/LOCKS.md`.
  2. **Strict Telemetry Field Allowlist (No Secret/PII Leakage into Client Bundle)**: Extract only explicit structural fields (project names, graph node/edge counts, commit SHAs/roles/verdicts, lock metadata, usage percentages/resets/token counts, learned entry titles/tags). Never serialize `process.env`, `~/.codex/auth*`, raw MCP headers, or arbitrary dotfiles into `app/` static JSON assets.
  3. **Path Containment**: Validate any resolved project/vault paths with `path.resolve` + prefix containment checks before reading, and reject symlink/traversal escapes outside expected roots.
  4. **Safe Subprocess & XSS-Safe UI Rendering**: If `generate-data.mjs` invokes `herd-ctl` or `git`, use `execFileSync` / `spawnSync` with argument arrays (`shell: false`), never string-concatenated shell commands. In React (`app/`), render all parsed Markdown/Git/Obsidian strings as escaped text nodes—never via `dangerouslySetInnerHTML` without sanitization.
