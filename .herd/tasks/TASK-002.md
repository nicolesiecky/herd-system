# Standalone Task (`TASK-002`)

- **Owner**: `executor` (Panel 3 — Gemini 4 Hydrogen)
- **Workspace**: `.`
- **Allowed Files / Scope**: `tests/obsidian-vault`
- **Assigned At**: 2026-11-19 14:37:02 CET

## Objective
Create comprehensive automated Node test suite in tests/obsidian-vault/test-vault-and-graph.mjs verifying: (1) real Studio Vault structure at '~/Documents/Obsidian Vault' (00 - Studio HQ.md markers, Projects.base & Lessons.base valid YAML via python3 yaml.safe_load, Studio Profile.md, 3 Playbooks, 4 Templates, .obsidian/{graph,templates,bookmarks}.json valid JSON with 5 colorGroups, .gitignore excluding regenerable 99 - Code Graphs/* AST stubs while tracking GRAPH_REPORT.md), (2) Global Graphify (~/.graphify/global-graph.json) listing >=6 indexed repos & herd-ctl memory recall returning real Vault + Graphify hits, (3) isolated /tmp vault test using HERD_OBSIDIAN_VAULT=/tmp/... verifying memory sync, verbatim preservation of custom text below <!-- HERD:MANUAL:START -->, memory learn for all 4 kinds (lesson, adr, security, intake), memory recall, and git-record auto-sync (never polluting real Vault), (4) codebase-memory-mcp binary stdio JSON-RPC initialize + tools/list returning 17 tools. Output JSON summary {suite, passed, failed, total, checks} to stdout and write tests/obsidian-vault/latest-result.json, exiting non-zero on failure. Run it to 100% pass, commit via herd-ctl git-record --cwd . --role executor --task TASK-002 --files tests/obsidian-vault --summary "add comprehensive Obsidian Vault, Graphify and codebase-memory-mcp tests", and release lock TASK-002.

## Mandatory Guardrails
1. Activate skill `herd-executor`.
2. Run `herd-ctl lock check --cwd . --owner executor --files tests/obsidian-vault` before editing.
3. Touch ONLY the Allowed Files above. If this task overlaps Neon's active work, STOP immediately.
4. Run relevant tests/checks for your changes.
5. Record changes in Git via `herd-ctl git-record --cwd . --role executor --task TASK-002 --files tests/obsidian-vault --summary "..."`.
6. Release lock (`herd-ctl lock release --cwd . --task TASK-002`) and report via `hc send`.
