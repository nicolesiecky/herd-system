# Herd Plan — System Build, Multi-Agent Dispatches & Verification

- **Phase 1–2 (Neon)**: Harden `herd-ctl`, Codex profiles, and Herdr templates; bootstrap `herd-system` Git repo (`system/` parity + `.herd/` + root workspace); restart peer panels in dedicated 2×2 `"Herd System"` Space with Herdr Changes panel visible.
- **Phase 3 (Architect + Hydrogen Disjoint Split)**:
  - **Panel 2 (`architect` — originally Argon, migrated to Gemini 4 Carbon High)**:
    1. Plan review (`PLAN-REVIEW-001.md`) on `.herd/PLAN.md`.
    2. Security & concurrency audit (`DB-SECURITY-002.md`) on `system/skills/herd-orchestrator/scripts/herd-ctl` and `app/scripts/generate-data.mjs`.
    3. Post-migration architecture review (`ADR-003.md`) by Gemini 4 Carbon High on updated `herd-ctl` (`--reviewer-backend`, provider-aware pacing).
  - **Panel 3 (`executor` — Hydrogen, strictly disjoint paths)**:
    1. `TASK-001` (`tests/system`): Herd CLI, locking concurrency, git-record role guards, worktrees, usage/queue/schedule, parity, `$HOME` safety guards.
    2. `TASK-002` (`tests/obsidian-vault`): Studio Vault structure, Bases YAML, Obsidian JSON configs, `.gitignore`, Global Graphify recall, isolated `/tmp` memory sync/learn/recall, `codebase-memory-mcp` JSON-RPC tools check.
    3. `TASK-003` (`tests/skills/{impeccable,design-taste-frontend,inspo,cook,impeccable+taste,impeccable+inspo,impeccable+cook,taste+inspo+cook}`): Isolated and pairwise executable skill verification suites.
- **Phase 4 (Neon Core Implementation under `neon-internal` lock on `app,cook,tests/skills/all-skills-combined`)**:
  - Ground design in live `inspo` MCP queries + `design-taste-frontend` + `impeccable` + `cook`.
  - Build real-data generator `app/scripts/generate-data.mjs` + Vite/React/TS Control Plane UI `app/` + `cook/` harness + `tests/skills/all-skills-combined/` + `tests/agents/` + master `tests/run-all.mjs`.
  - Render Chromium stills across desktop (`1440x900`), laptop (`1024x768`), and mobile (`390x844`) viewports; inspect screenshots directly; iterate via `cook` side-by-side comparisons and `impeccable detect` + `design-taste-frontend` checks.
- **Phase 5 (Claude Sonnet 5.5 Independent Review Loop -> Claude Opus 5.5 Gate)**:
  - Sync `herd-system` to Obsidian Vault (`--with-graph --html`), capture `graph.html` Chromium proof, update `app/` live snapshot, run `node tests/run-all.mjs` (100% pass).
  - Dispatch independent Panel 4 review (`Claude Sonnet 5.5 High`, `REV-001+`) auditing tests, security, Vault sync, AND visual design (`cook/stills/` + `cook/compare/` vs `cook/refs/`), iterating until verdict `APPROVE` and unprimed **Design Score >= 9.0 / 10**.
  - Final confirmation release gate via **Claude Opus 5.5 (High)** (`--ultra`), final parity sync, lock release, and Vault commit.
