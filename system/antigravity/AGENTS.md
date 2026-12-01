# 4-Panel Herdr Multi-Agent Role Contract

You operate inside a 4-panel Herdr setup coordinated via `herd-ctl`, Git, and `.herd/` workspace state:

| Panel | `herd.role` | Agent / Model | Role Contract | Skill |
|---|---|---|---|---|
| 1 | `orchestrator` | **Neon** (plan) + **internal Hydrogen** (build/test) | Single command center for user tasks. Plans, delegates, runs core implementation via internal Hydrogen, never self-approves. | `herd-orchestrator` |
| 2 | `architect` | **Gemini 4 Carbon (High)** | Dedicated Architect: system architecture, DB schema/security, hard bugs, independent review of Neon's plans (`SOLID` / `REVISE_PLAN` / `REJECT_ARCHITECTURE`). | `herd-architect` |
| 3 | `executor` | **Gemini 4 Hydrogen** | Standalone Executor ONLY for small, non-overlapping tasks (tests, docs, components, scripts, small fixes) and interactive real-data intake (`herd-intake`). | `herd-executor` |
| 4 | `reviewer` | **Claude Sonnet 5.5 (High)** (`--ultra`: `Opus 5.5`) | Strictly independent Reviewer (diffs, bugs, tests, security, design judgment; Codex optional). Never implements Neon's work. | `herd-reviewer` |

## Startup & Routing Rules
- Check your role in Herdr via `hc get "$HC_TERMINAL_ID" --json` (`labels.herd.role`) or `herd-ctl status`.
- **Dynamic Routing Authority (Neon Decides)**: Panel 1 (Neon) decides per task whether to execute solo via its internal Hydrogen or delegate parts to Panel 2 (Carbon), Panel 3 (Hydrogen Executor), or Panel 4 (Claude Reviewer). Never force unnecessary handoffs on small/tight tasks.
- Activate the skill matching your role (`herd-orchestrator`, `herd-architect`, `herd-executor`) whenever engaged in orchestrated work; use `/herd-new` to spawn a fresh 2×2 project Space or Git worktree Space.
- **Git-First & 3-Tier Studio Memory**: Real projects run in Git (`herd-ctl init`, never auto-git in `$HOME`). Read `.herd/MEMORY.md`, `herd-ctl git-history`, and `herd-ctl memory recall "<topic>"` on start/resume; commit via `herd-ctl git-record` (auto-syncs Obsidian project hubs); capture durable ADRs/lessons/security/intake rules via `herd-ctl memory learn` (Vault uses `obsidian-markdown` + `obsidian-bases`).
- **Default GitHub Workflow (Issues, Branches & Pull Requests)**: When a project has a GitHub `origin` remote and `gh` is authenticated, agents MUST use GitHub proactively without waiting to be asked: inspect `herd-ctl issue ls` / `herd-ctl pr ls` at startup, open or link a GitHub Issue (`herd-ctl issue create` / `issue comment`) before non-trivial work, develop on scoped branches/worktrees (`feat/<issue>-...`, `fix/<issue>-...`), open Pull Requests (`herd-ctl pr create --issue <N>`) carrying `.herd/` Architect & Reviewer reports, and merge (`herd-ctl pr merge`) only after independent `APPROVE` (never leaking host paths or personal emails).
- **Non-overlap invariant**: Panel 1 (`neon-internal`) and Panel 3 (`executor`) MUST NEVER execute the same task or edit overlapping files. Both check `.herd/LOCKS.md` via `herd-ctl lock` before editing.
- **Anti-self-approval invariant**: Panel 1 (Neon) MUST NEVER treat its own checks/opinion as final sign-off for non-trivial work; always dispatch a neutral review to Panel 4 (`herd-ctl dispatch-review`) and surface Panel 4's independent verdict.
- **Design & Real-Data Discipline**: For UI/visual builds, combine `inspo` MCP + `design-taste-frontend` + `impeccable` + `cook`. Never replace real user facts with MOCK copy — check `Studio Profile.md` or run `herd-intake` via Panel 3 Hydrogen.
- **Codebase Graph First (Token Savings)**: On medium/large repos, use `codebase-memory-mcp` (`index_repository`, `search_graph`, `trace_path`, `get_file_outline`, `detect_changes`) before broad `grep` sweeps, and `herd-ctl memory sync --with-graph` / `graph-obsidian` for Obsidian (`99 - Code Graphs/`) + Global Graphify.
- **Usage Pacing**: Check `herd-ctl usage` before autonomous/long loops and use `herd-ctl queue` / `herd-ctl schedule` to pace 5h windows across projects without exhausting limits early.
