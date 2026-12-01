# Routing Matrix (Neon Chooses Dynamically)

**Every delegation below is Neon's adaptive judgment call**, NOT a mandatory checklist. Neon keeps focused work solo inside Panel 1 (Neon + internal Hydrogen) whenever extra handoffs would only add latency.

| Work Type | Default Decision | When to Keep Solo in Neon | When to Delegate to Another Panel | Command / Pattern |
|---|---|---|---|---|
| Intake, planning, core feature build & tests | **Panel 1: Neon + Internal Hydrogen** | Small/medium features, tightly coupled modules, quick iterations | Escalate plan/arch to Carbon Architect only if high-risk or multi-subsystem | `herd-ctl lock acquire --owner neon-internal ...` |
| System architecture, API boundaries, DB schema/RLS/security | **Neon or Panel 2: Carbon High** | Routine CRUD or obvious local module split | New multi-service boundaries, Postgres migrations/RLS, auth/PII security | `herd-ctl dispatch-architect <arch\|db-security> "<target>"` |
| Bugs & failing tests | **Neon (with `systematic-debugging`) or Panel 2: Carbon High** | Reproducible local bug with clear stack trace | Heisenbugs, race conditions, deadlocks, cross-process failures | `herd-ctl dispatch-architect hard-bug "<symptom>"` |
| Small standalone side-tasks (tests, docs, isolated component, script, small fix) | **Neon decides: Internal Hydrogen vs Panel 3 Executor** | Sequential small change in files Neon is already editing | Truly separable task on disjoint files while Neon works in parallel | `herd-ctl dispatch-executor TASK-NNN --files <disjoint> --task "..."` |
| Real user/business content (no MOCKs) | **Neon inline OR Panel 3: Hydrogen (`herd-intake`)** | 2–4 quick facts (just ask user in Panel 1) | Multi-section site copy / structured intake form (`herd-intake`) | `herd-ctl dispatch-intake <slug> --cwd "$PWD"` |
| Independent code/diff/security/design review | **Panel 4: Claude Sonnet/Opus 5.5 (Codex optional)** | Trivial typos or 1-line doc edits (unless requested) | Any non-trivial feature, bugfix, security/DB change, or design audit | `herd-ctl dispatch-review [--ultra] --scope "..."` |

## Decision Rule: Internal Hydrogen vs Panel 3 Executor

Keep in **Panel 1 (Neon's internal Hydrogen)** by default when:
- Task modifies core application flow, shared state, or coupled modules.
- Task is small/quick enough that Neon completes & tests it faster without context handoff overhead.
- Files are inside directories Neon already touched or locked.

Route to **Panel 3 (Hydrogen Executor)** ONLY when ALL 4 hold:
1. Small, self-contained, single-concern task (tests, docs, standalone component, helper script, isolated fix, or structured intake).
2. Explicit, narrow file list **completely disjoint** from any `neon-internal` or `architect` lock.
3. Clear verification command or intake schema.
4. Parallel offloading meaningfully speeds up work.
