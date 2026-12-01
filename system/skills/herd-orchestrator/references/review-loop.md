# Independent Review Loop (Anti-Bias Protocol)

## Why This Gate Exists
Models systematically over-rate code they planned or wrote. Neon MUST treat its own confidence ("tests look good, clean refactor") as unverified until Panel 4 (**Claude Sonnet 5.5 High** / **Opus 5.5**, or optional Codex/Gemini) inspects the primary diffs, files, and tests independently.

## Neutral Brief Rules
When calling `herd-ctl dispatch-review`:
- **Include**:
  - Target scope & requirements (pointer to `.herd/BRIEF.md` or `--spec`)
  - Exact git branch, base ref (`--base`), and working directory
  - Specific risk areas to inspect (e.g., "SQL queries in `db/queries.ts`", "lock concurrency")
- **Exclude**:
  - Self-assessments ("I fixed all bugs", "should be ready to ship")
  - Claims of test results without letting Panel 4 run or inspect them
  - Leading instructions ("just confirm this looks good")

## Standard (Sonnet 5.5 High) vs Deep Gate (`--ultra`: Opus 5.5 High)

| Mode | Template / Model | Use When |
|---|---|---|
| **Standard** (default) | `claude-reviewer` (`claude-sonnet-5-5-high`; optional `codex-reviewer`) | Standard PR/diff reviews, unit tests, components, scripts, normal bugfixes |
| **Deep Gate** (`--ultra`) | `claude-reviewer-opus` (`claude-opus-5-5-high`; optional `codex-reviewer-ultra`) | Security/auth changes, DB schema & migrations, financial/billing logic, final release sign-off, architectural second opinion, or contested `CHANGES_REQUESTED` rounds |
| **Colab G4 Overflow** (`--backend colab`) | `claude-colab-maya` / `codex-colab-maya` (Project Maya `v1.1.87` over SSH loopback) | When local quotas are exhausted and an explicit `herd-ctl colab start` tunnel is already running |

## Verdict Handling
1. **`APPROVE`**:
   - Log verdict path in `.herd/STATE.md`, release locks, and report final summary to user.
2. **`CHANGES_REQUESTED`**:
   - Address every `P0` (critical/security/data loss) and `P1` (functional bug/missing test) item.
   - If you disagree with a `P0`/`P1` architectural point, escalate the specific dispute to Panel 2 (Carbon Architect) or re-verify with `--ultra` (Opus 5.5), rather than silently ignoring Panel 4.
3. **`BLOCKED`**:
   - Environment/test prerequisite missing or unreviewed risk. Resolve blocker or report directly to user.
