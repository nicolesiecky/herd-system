# Carbon Architect Audit Checklists

## 1. Independent Plan Review (`plan-review`)
- **Problem Alignment**: Does `.herd/PLAN.md` actually solve `.herd/BRIEF.md` without scope bloat?
- **Work Partitioning**: Are Neon's `neon-internal` locks and any Panel 3 `executor` tasks strictly disjoint in files and shared state?
- **Failure & Edge Cases**: Partial failures, retries, idempotency, null/empty inputs, race conditions, timeouts.
- **Migration & Rollback**: Can schema/config changes deploy safely and revert cleanly?
- **Verification**: Are the planned test commands actually proving the risky invariants?

## 2. Database & Security Audit (`db-security`)
- **Authorization & Access Control**: Server-side enforcement on every route/RPC, RLS policies (`auth.uid()`, tenant scoping), privilege escalation paths, IDOR.
- **Injection & Query Safety**: Parameterized queries everywhere, ORM raw query traps, dynamic identifiers/sort fields allowlisted.
- **Transactions & Concurrency**: Atomic multi-step writes, isolation level (`READ COMMITTED` vs `SERIALIZABLE` / `SELECT ... FOR UPDATE`), deadlock order, unique constraints as final invariant.
- **Migrations**: Lock duration (`ALTER TABLE` on hot tables), NOT NULL backfills, index creation (`CONCURRENTLY`), zero-downtime compatibility between old and new code.
- **Secrets & PII**: No secrets/tokens in logs, responses, client bundles, or `.herd/` artifacts; least-privilege credentials; safe error messages.

## 3. Architecture Review (`arch`)
- **Boundaries & Coupling**: Single source of truth, clear ownership of state mutations, no circular dependencies.
- **Lifecycle & Shutdown**: Resource cleanup, connection pools, background workers, signal handling, crash recovery.
- **Scalability & Latency**: N+1 queries, unbounded memory/pagination, blocking calls on event loops.

## 4. Hard Bug RCA (`hard-bug`)
- **Observed Symptom vs Invariant Violated**: Exact reproduction steps, logs, stack traces, or timing conditions.
- **Causal Chain**: Entry point -> state transition -> faulty assumption -> observable failure (`file:line`).
- **Disproven Hypotheses**: Explicitly list what was checked and ruled out so Neon does not re-debug dead ends.
- **Fix Blueprint & Regression Test**: Minimal safe patch + exact test case that fails before fix and passes after.
