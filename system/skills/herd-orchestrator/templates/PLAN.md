# Execution Plan (`.herd/PLAN.md`)

> Written by **Panel 1 (Neon)**. Non-trivial plans, architecture, or DB/security changes MUST be reviewed by **Panel 2 (Gemini 4 Carbon High)** via `herd-ctl dispatch-architect plan-review .herd/PLAN.md`.

## Summary
<short architectural & implementation summary>

## Carbon Architect Plan Review Status
- **Status**: `PENDING` | `SOLID` | `REVISE_PLAN` | `REJECT_ARCHITECTURE`
- **Review File**: `.herd/arch/PLAN-REVIEW-001.md`

## Work Partitioning (Strict Non-Overlap)

### Core Work — Neon Internal Hydrogen (`owner: neon-internal`)
- **Files/Dirs to lock**: `<path1>`, `<path2>`
- **Steps**:
  1. <step>
  2. <step>
- **Verification**: `<test / lint / build commands>`

### Standalone Parallel Work — Panel 3 Executor (`owner: executor`, optional)
> ONLY small standalone tasks (tests, docs, isolated components, scripts, small fixes) on completely disjoint files.
- [ ] `TASK-001`: <title> | **Files**: `<disjoint-path>` | **Test**: `<cmd>`

## Risks & Rollback
- <key risks and rollback plan>
