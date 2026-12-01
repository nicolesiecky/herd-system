# Git-First Audit Trail, Worktrees & GitHub Workflow

## 1. Git-First Project Rule
- Every real project uses Git (`herd-ctl init` automatically initializes `git init -b main` if absent, except in `$HOME` where auto-git is refused for safety).
- `.herd/` plans, specs, ADRs, intakes, memory, and review verdicts are committed in Git (`.herd/.gitignore` excludes only `.locks.flock` and `*.tmp`).
- **Any agent reading a repo runs `herd-ctl git-history` first** to see what Neon, Carbon Architect, Hydrogen, and Panel 4 Reviewer already decided and committed.

## 2. Per-Agent Atomic Commits (`herd-ctl git-record`)
Each role records its own milestones cleanly with structured Git trailers (`Herd-Role`, `Herd-Agent`, `Herd-Task`, `Herd-Verdict`):

```sh
# Panel 1 (Neon / Internal Hydrogen)
herd-ctl git-record --cwd "$PWD" --role orchestrator --task CORE-01 --files src/core.ts,.herd/PLAN.md,.herd/STATE.md --summary "implement core parser"

# Panel 2 (Carbon Architect) — stages .herd/arch/ + .herd/MEMORY.md automatically
herd-ctl git-record --cwd "$PWD" --role architect --task ARCH-01 --verdict SOLID --summary "review auth architecture"

# Panel 3 (Hydrogen Executor)
herd-ctl git-record --cwd "$PWD" --role executor --task TASK-01 --files tests/parser.test.ts --summary "add parser unit tests"

# Panel 4 (Independent Reviewer: Claude Sonnet/Opus or Codex) — strictly limited to .herd/reviews/ and .herd/MEMORY.md
herd-ctl git-record --cwd "$PWD" --role reviewer --task REV-001 --verdict APPROVE --summary "independent review REV-001"
```

> **Safety Invariant**: `herd-ctl git-record --role reviewer` rejects any file outside `.herd/reviews/` and `.herd/MEMORY.md` (`exit 2`), guaranteeing Panel 4 never accidentally commits application code during review.

## 3. Git Worktrees (Parallel Feature / Branch Isolation)
When working on parallel branches without colliding in the main checkout:
```sh
herd-ctl worktree new feat/payments --cwd /path/to/repo       # creates ~/.herdr/worktrees/<repo>/feat-payments + 2x2 Space
herd-ctl worktree list --cwd /path/to/repo
herd-ctl worktree remove feat/payments --cwd /path/to/repo
```

## 4. Default GitHub Issues & Pull Requests (`gh`)
Whenever a repo has a GitHub `origin` remote (`gh auth status` active), panels use GitHub proactively without waiting to be asked:
```sh
# 1. Inspect project history alongside open Issues & PRs
herd-ctl git-history --github --cwd "$PWD"
herd-ctl issue ls --cwd "$PWD"
herd-ctl pr ls --cwd "$PWD"

# 2. Open or update a tracked GitHub Issue before non-trivial work (links .herd/STATE.md)
herd-ctl issue create --cwd "$PWD" --title "Implement feature X" --label enhancement
herd-ctl issue comment --cwd "$PWD" --issue 12 --body "Root cause / architecture plan in .herd/arch/ADR-001.md"

# 3. Create PR on feature branch feat/<issue>-... (auto-adds Closes #<issue> + sanitized .herd/ reports)
herd-ctl pr create --cwd "$PWD" --issue 12 --title "feat: implement feature X"

# 4. Post independent review/ADR verdict onto an open PR, then merge only after APPROVE
herd-ctl pr comment --cwd "$PWD" --body-file .herd/reviews/REV-001.md
herd-ctl pr merge --cwd "$PWD" --delete-branch --require-review
```
