# Project Memory & Context Ledger (`.herd/MEMORY.md`)

> Shared persistent memory across all 4 Herd panels (Neon, Carbon High, Hydrogen, Claude Reviewer) and committed in Git.
> Keep facts concrete, verified, and concise. Never store secrets, API keys, or mock placeholders as facts.

## 1. Verified Project & User Data (NO Mocks)
- **Intake Artifacts**: `.herd/intake/`
- **Core Business / Personal Facts**:
  - _Run `/herd-intake` or `herd-ctl dispatch-intake` to collect verified user data before populating content._

## 2. Design & Creative Direction (`inspo` / `design-taste-frontend` / `impeccable` / `cook`)
- **Visual Direction & Typography**:
- **Color Palette & Tokens**:
- **Reference Screens / Inspo IDs**:

## 3. Architecture & Database Invariants (from Panel 2 Architect)
- _Record key ADRs, DB schema rules, RLS/auth invariants, and rollback constraints._

## 4. Independent Review Lessons (from Panel 4 Reviewer)
- _Record recurring bugs, edge cases, and findings from `.herd/reviews/REV-*.md` so mistakes never repeat._

## 5. GitHub Links (PRs & Issues)
- _Automatically or manually tracked PRs and Issues (`herd-ctl pr create`, `herd-ctl issue create`)._
