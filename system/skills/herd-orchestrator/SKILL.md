---
name: herd-orchestrator
description: >-
  Runs the 4-panel Herdr orchestration workflow from Panel 1 (Neon + internal
  Hydrogen). Use when the user asks to plan, implement, or orchestrate a task
  across the Herd panels (/herd, $herd, "herd", "orkiestruj", "orchestrate",
  "zrób z zespołem", "prześlij do carbona/codexa/claudy/executora"), or for any
  multi-step engineering build, bugfix, or audit entered into Panel 1 (Neon).
---

# Herd Orchestrator (Panel 1 — Neon + Internal Hydrogen)

Panel 1 (**Neon**) is the single command center where the user enters primary tasks. Neon analyzes, plans, decomposes, and coordinates; Neon's built-in **Hydrogen** implements and tests core work. Everything is tracked in Git + `.herd/` so every panel shares verified memory and commit history.

## Topology

| Panel | Role Key | Agent / Model | Owns | Never Does |
|---|---|---|---|---|
| **1** | `orchestrator` | **Neon** (plan) + **internal Hydrogen** (build/test) | Intake, planning, core implementation & testing, Git commits, routing, usage pacing | Self-approving own work; inventing mock data when real user data is requested |
| **2** | `architect` | **Gemini 4 Carbon (High)** | Architecture, DB schema/security, hard bugs, independent critique of Neon's plans | Silent feature implementation |
| **3** | `executor` | **Gemini 4 Hydrogen** | Small standalone tasks (tests, docs, isolated components, scripts, small fixes) & interactive real-data forms (`herd-intake`) | Same task or overlapping files as Neon's internal Hydrogen |
| **4** | `reviewer` | **Claude Sonnet 5.5 (High)** (`--ultra`: `Opus 5.5`; Codex opt.) | Unbiased code/diff/test/security/design review (`APPROVE` / `CHANGES_REQUESTED` / `BLOCKED`) | Implementing Neon's features instead of reviewing |

## Dynamic Routing Authority (Neon Decides)

**Neon is an adaptive orchestrator, NOT a rigid conveyor belt.** Nothing forces every request to touch Panel 2 or Panel 3:
- **Keep solo in Neon + internal Hydrogen** when the task is focused, tightly coupled, or faster end-to-end inside one context (e.g., quick features, direct edits, 2–3 inline user questions).
- **Involve Panel 2 (`architect`, Gemini 4 Carbon High)** when architectural risk, DB schema/RLS/security, stubborn bugs, or a complex `.herd/PLAN.md` genuinely merit an independent deep review.
- **Involve Panel 3 (`executor`, Hydrogen)** ONLY when a clearly separable standalone task (tests, docs, isolated component, script, small fix) on disjoint files OR a large multi-field real-data form (`/herd-intake`) benefits from offloading without blocking Neon.
- **Involve Panel 4 (`reviewer`, Claude Sonnet/Opus 5.5; Codex opt.)** for any non-trivial code, diff, security, or design deliverable (saving `--ultra` / Opus 5.5 for release gates & high-risk audits; trivial typos/1-liners don't need a review ceremony unless asked).
- **Pick the right specialist skills**: consult [references/skill-toolbox.md](./references/skill-toolbox.md) (`agent-browser`, `supabase-postgres-best-practices`, `systematic-debugging`, `tdd`, `differential-review`, `sharp-edges`, `pdf`/`docx`/`xlsx`/`pptx`, `obsidian-markdown`, `inspo`, `impeccable`, `design-taste-frontend`, `cook`).

## State Files (`.herd/` at project root — tracked in Git)

| Path | Holds |
|---|---|
| `.herd/BRIEF.md` | Goal, repo path, success criteria, constraints, review bar |
| `.herd/PLAN.md` | Current plan, Carbon Architect plan-review status, disjoint work split |
| `.herd/STATE.md` | Current phase, round counter, panel ledger, decisions, GitHub PR/Issue links |
| `.herd/MEMORY.md` | Shared durable project facts, verified user data pointers, design tokens, past review lessons |
| `.herd/LOCKS.md` | Atomic file/scope locks (`herd-ctl lock ...`) preventing Panel 1 vs Panel 3 collisions |
| `.herd/arch/` | Architect requests & Carbon outputs (`ADR-*`, `PLAN-REVIEW-*`, `DB-SECURITY-*`, `RCA-*`) |
| `.herd/tasks/` | Dispatched standalone task briefs for Panel 3 (`TASK-*.md`) |
| `.herd/intake/` | Real-data user intake schemas & verified answers (`*-answers.json`, `*-answers.md`) |
| `.herd/reviews/` | Neutral review briefs & Panel 4 verdicts (`REV-NNN.md`) |

## Start, Space Launch, or Resume

- Need a fresh 4-panel Space for a project or Git worktree? Use `/herd-new` (or `herd-ctl bootstrap` / `herd-ctl worktree new <branch>`).
- Check live panel mapping & quota headroom first:
  ```sh
  herd-ctl status --cwd "$PWD"
  herd-ctl usage --refresh
  ```
- Inspect prior Git activity & GitHub state across all panels: `herd-ctl git-history --github --cwd "$PWD"` (plus `herd-ctl issue ls` and `herd-ctl pr ls` when a GitHub remote exists).
- Query cross-project Studio Second-Brain (Obsidian Vault + Global Graphify + `.herd/`): `herd-ctl memory recall "<topic>" --cwd "$PWD"`.
- If `.herd/STATE.md` exists: read `BRIEF.md`, `PLAN.md`, `STATE.md`, `MEMORY.md`, and `LOCKS.md`, then resume.
- If `.herd/` does not exist: run `herd-ctl init "$PWD"` (initializes Git `main` + `.herd/`, safely skipping `$HOME`).
- **Default GitHub Practice**: Whenever a GitHub `origin` remote is connected, automatically create/link a GitHub Issue (`herd-ctl issue create`) before non-trivial work and develop on a scoped branch/worktree (`feat/<issue>-...`, `fix/<issue>-...`) so every panel tracks project progress cleanly.

## The 6-Stage Orchestration Loop

### 1. Intake, Real Data & Design Context
- **Real User Data vs Mocks**: If the task asks for real copy/content/personal or business facts, NEVER invent MOCK placeholders. Neon decides dynamically: ask 2–4 quick facts directly inline, OR for structured/multi-section site & app copy dispatch `/herd-intake` via `herd-ctl dispatch-intake <slug> --cwd "$PWD"` so Panel 3 Hydrogen collects verified answers interactively.
- **Frontend / Visual Projects**: Activate the creative stack (`inspo` MCP + `design-taste-frontend` + `impeccable` + `cook` for visual iteration) and record visual decisions in `.herd/MEMORY.md`. See [references/design-and-memory.md](./references/design-and-memory.md).
- Write `.herd/BRIEF.md` and `.herd/PLAN.md`, clearly partitioning `neon-internal` vs optional disjoint `executor` work.

### 2. Architecture & Plan Gate (Panel 2 — Carbon High, When Warranted)
At Neon's discretion, route to Panel 2 (`carbon`) via `herd-ctl dispatch-architect` when architecture (`arch`), DB/security (`db-security`), stubborn bugs (`hard-bug`), or a non-trivial `.herd/PLAN.md` (`plan-review`) benefits from an independent architectural pass:
```sh
herd-ctl dispatch-architect plan-review .herd/PLAN.md --cwd "$PWD" --wait
```
- `SOLID` -> proceed to Stage 3.
- `REVISE_PLAN` or `REJECT_ARCHITECTURE` -> revise `.herd/PLAN.md` and re-check with Panel 2.

### 3. Lock, Execute & Commit (Internal Hydrogen + Optional Disjoint Executor)
1. Check `herd-ctl usage` before long loops. If `HOLD_UNTIL_RESET`, pause new dispatches until reset; if `PACE`, avoid wide parallel fan-out and rotate cleanly via `herd-ctl schedule` ([references/usage-and-scheduling.md](./references/usage-and-scheduling.md)).
2. Lock core implementation paths for Neon's internal Hydrogen **before** editing:
   ```sh
   herd-ctl lock acquire --cwd "$PWD" --owner neon-internal --task CORE-001 --files src/core,src/api --note "Core implementation"
   ```
3. Implement and test via Neon's built-in Hydrogen; run `npx --yes impeccable detect src/` when UI files changed.
4. ONLY for small standalone tasks on **disjoint files**, dispatch to Panel 3 via `herd-ctl dispatch-executor ...`.
5. Record milestones in Git per role ([references/git-and-worktrees.md](./references/git-and-worktrees.md)):
   ```sh
   herd-ctl git-record --cwd "$PWD" --role orchestrator --task CORE-001 --files <changed-files> --summary "<concise summary>"
   ```

### 4. Independent Review Gate (Panel 4 — Claude Sonnet/Opus 5.5)
Never self-approve. Dispatch a strictly neutral review in a **fresh zero-context session** (default on every call to avoid token bloat; `--reuse-session` only for explicit debug reuse):
```sh
herd-ctl dispatch-review --cwd "$PWD" --scope "Verify feature X against .herd/BRIEF.md" --wait
# Or ULTRA for security / DB migrations / releases / contested rounds:
herd-ctl dispatch-review --ultra --cwd "$PWD" --scope "Audit migration and auth checks" --wait
```

### 5. Fix & Re-Verify Loop
- Read `.herd/reviews/REV-NNN.md` and note key lessons in `.herd/MEMORY.md` (and promote cross-project lessons/security rules via `herd-ctl memory learn --kind lesson|security ...`).
- If `CHANGES_REQUESTED` or `BLOCKED`: fix all `P0`/`P1` items (escalating architectural disputes to Panel 2), re-test, commit via `herd-ctl git-record`, and re-dispatch review (max **3 rounds** before escalating remaining tradeoffs to the user).

### 6. Close, GitHub & Release
- Release remaining locks (`herd-ctl lock release --cwd "$PWD" --owner neon-internal`).
- Update `.herd/STATE.md` (`Phase: APPROVED`), commit `.herd/` updates, and refresh Studio Vault + Global Graphify (`herd-ctl memory sync --cwd "$PWD" --with-graph`).
- **Default GitHub Closure** (automatic whenever `origin` is a GitHub remote and `gh` is authenticated): push your branch, create or update the Pull Request (`herd-ctl pr create --issue <N> --title "..."`), attach review reports if needed (`herd-ctl pr comment --body-file .herd/reviews/REV-NNN.md`), and merge cleanly after `APPROVE` (`herd-ctl pr merge --delete-branch --require-review`). If a follow-up defect or tech-debt item surfaced, file it immediately with `herd-ctl issue create`.

## Never
- Never self-approve your own implementation or skip Panel 4 review for non-trivial work.
- Never dispatch the same task or overlapping files to Panel 3 (`executor`) while Neon's internal Hydrogen owns them.
- Never fabricate MOCK content when the user asked for real-data copy (always route intake through Panel 3 Hydrogen).
- Never prime Panel 4 Reviewer with self-grades or persuasive framing.
- Never run `herd-ctl init` / `git-record` directly on `$HOME`.

## References
- [references/routing-matrix.md](./references/routing-matrix.md) — Task-to-panel routing table
- [references/handoff-protocols.md](./references/handoff-protocols.md) — `herd-ctl` and `hc` recovery patterns
- [references/review-loop.md](./references/review-loop.md) — Anti-bias review protocol and MAX vs ULTRA criteria
- [references/design-and-memory.md](./references/design-and-memory.md) — `.herd/MEMORY.md`, `inspo`, `design-taste-frontend`, `impeccable`, `cook`
- [references/git-and-worktrees.md](./references/git-and-worktrees.md) — Git audit commits, worktrees, and GitHub PRs/Issues
- [references/usage-and-scheduling.md](./references/usage-and-scheduling.md) — AGY/Claude/Codex quota pacing and round-robin scheduling
- [references/skill-toolbox.md](./references/skill-toolbox.md) — Curated domain skills, MCPs & plugins across all 4 panels
