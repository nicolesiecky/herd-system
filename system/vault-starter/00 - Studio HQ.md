---
title: Studio HQ
type: dashboard
tags:
  - studio
  - herd
  - second-brain
---

# Studio HQ — Second Brain

> [!important] Unified 3-Tier Memory Architecture
> 1. **`.herd/` (Git Project Ledger)**: Live `PLAN.md`, `LOCKS.md`, `MEMORY.md`, `INTAKE.md`, and `reviews/REV-NNN.md` inside each repository.
> 2. **Obsidian Vault (Curated Studio Memory)**: Cross-project identity, intake profiles, architecture decisions, security patterns, and synchronized project hubs.
> 3. **Graphify Global + `codebase-memory-mcp`**: AST/graph intelligence for cross-repo recall (`herd-ctl memory recall`) and deep symbol/call-path queries during coding.

## Active Bases & Knowledge Indexes

- [[Projects.base|Projects Database (Obsidian Base)]]
- [[Lessons.base|Lessons & Playbooks Database (Obsidian Base)]]
- [[Studio Profile]] — Personal & brand identity, real user facts (single source of truth to prevent MOCK copy)
- [[Cross-Project Lessons]] — Hard-won bugs, review lessons, and workflow rules across repos
- [[Architecture Decisions]] — Cross-project ADRs and patterns from Carbon & Neon
- [[Security Patterns]] — Recurring security findings and mitigations across reviews

## Projects Index

<!-- HERD:PROJECTS:START -->
| Project | Status | Branch | Last Role | Verdict | Nodes | Edges | Updated |
|---|---|---|---|---|---|---|---|
<!-- HERD:PROJECTS:END -->

## Quick Commands

```bash
herd-ctl memory status
herd-ctl memory sync --cwd . --with-graph
herd-ctl memory recall "auth"
herd-ctl memory learn --kind lesson --title "Lesson Title" --body "..." --tags security,react
```
