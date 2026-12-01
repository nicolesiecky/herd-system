# Independent Review Rubric (Panel 4 — Claude Sonnet 5.5 / Opus 5.5 / Optional Codex)

## Severity Classification

| Level | Verdict Effect | Definition |
|---|---|---|
| **P0** | Blocks (`CHANGES_REQUESTED` / `BLOCKED`) | Security vulnerability, data loss/corruption, crash in core path, broken auth/ACL, race condition, broken build |
| **P1** | Blocks (`CHANGES_REQUESTED`) | Functional defect on edge cases, silent error swallowing, missing migration/rollback safety, missing or bogus tests for risky behavior, broken contract/API |
| **P2** | Advisory or blocks if pervasive | Maintainability trap, duplicated non-trivial logic, unclear error handling, performance hazard (`O(n^2)` / N+1) |
| **Nit** | Non-blocking | Minor style, naming, or local clarity improvement |

## Verdict Rules
- **`APPROVE`**: Zero `P0` and zero `P1` findings; independent verification commands ran and passed (or explicit non-code scope verified).
- **`CHANGES_REQUESTED`**: Any `P0` or `P1` defect, untested risky path, or design flaw that breaks requirements/invariants.
- **`BLOCKED`**: Cannot verify safely (missing environment/fixtures, failing baseline tests unrelated to diff, dirty conflicting workspace, missing spec).

## What to Check Every Time
1. **Correctness & Edge Cases**: Off-by-one, null/undefined, empty collections, unicode/paths with spaces, error recovery, partial writes, idempotency.
2. **Security & Data Safety**: Input validation, shell/SQL/path injection, privilege checks, secret leakage, unsafe deserialization, symlink/traversal issues.
3. **Tests & Honesty**: Do tests fail when the implementation breaks? Watch for mocked-away invariants, skipped assertions, or tests checking implementation trivia instead of contracts.
4. **Architecture & Design Second Opinion**: Is the design unnecessarily complex, tightly coupled, or fighting the existing codebase? Be blunt and constructive regardless of what Neon or Carbon Architect proposed.
