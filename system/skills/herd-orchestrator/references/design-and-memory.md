# Design Stack & Project Memory Guide

## 1. Unified 3-Tier Studio Second-Brain Memory
Herd combines three layers so every panel and every repository shares durable context without re-scanning codebases:

1. **`.herd/` (Git Project Ledger)**: Every project initialized with `herd-ctl init` tracks `BRIEF.md`, `PLAN.md`, `STATE.md`, `MEMORY.md`, `LOCKS.md`, `arch/`, `tasks/`, `intake/`, and `reviews/` in Git.
2. **Obsidian Studio Vault (`~/Documents/Obsidian Vault`)**:
   - `00 - Studio HQ.md`, `Projects.base`, `Lessons.base` — cross-project command dashboard & Obsidian Bases tables.
   - `01 - Identity & Brand/Studio Profile.md` — single source of truth for verified owner/brand copy (check before `/herd-intake`).
   - `02 - Projects/<name>/<name>.md` — synchronized project hubs (`<!-- HERD:SYNC -->` auto-updated; `<!-- HERD:MANUAL -->` preserved forever).
   - `03 - Playbooks & Lessons/` — durable lessons (`Cross-Project Lessons.md`), ADRs (`Architecture Decisions.md`), and security rules (`Security Patterns.md`).
   - `99 - Code Graphs/<name>/` — 0-LLM Tree-sitter Graphify exports (`GRAPH_REPORT.md`, `graph.canvas`, linked notes; AST stubs gitignored).
3. **Graphify Global (`~/.graphify/global-graph.json`) + `codebase-memory-mcp`**:
   - Live coding symbol/call-path queries use `codebase-memory-mcp` (`search_graph`, `trace_path`, `detect_changes`).
   - Cross-repo recall and Obsidian exports run via `herd-ctl memory`:
     ```sh
     herd-ctl memory status
     herd-ctl memory recall "auth"              # Obsidian playbooks + project hubs + .herd/ + Global Graphify
     herd-ctl memory sync --cwd . --with-graph # Refresh hub + 99 - Code Graphs/<name> + Global Graphify
     herd-ctl memory learn --kind lesson --title "Concise rule" --body "..." --project my-app --tags nextjs
     ```
- **Automatic Sync**: `herd-ctl git-record` automatically triggers a lightweight (`with_graph=False`) Obsidian hub sync (skip with `--no-memory-sync`).
- **When to Read & Write**:
  - **On start/resume/compaction**: Read `.herd/MEMORY.md` alongside `BRIEF.md` and `STATE.md`, run `herd-ctl git-history`, and run `herd-ctl memory recall "<topic>"` before planning.
  - **When durable knowledge appears**: Capture verified intake facts (`--kind intake`), Carbon ADRs (`--kind adr`), Reviewer security findings (`--kind security`), or review lessons (`--kind lesson`) with `herd-ctl memory learn`.
  - **Direct Vault editing**: Follow `obsidian-markdown` (`[[wikilinks]]`, callouts, frontmatter, escaped `\|` in tables) and `obsidian-bases` (`.base` YAML schemas).

## 2. Visual, UI & Creative Stack (Mandatory for Frontend / Visual Projects)
Combine these installed tools/skills rather than shipping generic boilerplate UI:

1. **`inspo` MCP** (configured in both `agy` and `codex`):
   - Call `recommend` / `search_screens` / `find_components` / `get_design_system` before laying out new pages or UI sections to anchor real macrostructure and visual direction.
2. **`design-taste-frontend`** (Taste Skill):
   - Enforces intentional art direction, typography hierarchy, deliberate spacing, anti-slop discipline, and real visual media instead of generic AI cards/gradients.
3. **`impeccable`**:
   - Use for UI craft/critique/polish and run deterministic quality detection before review:
     ```sh
     npx --yes impeccable detect src/
     ```
4. **`cook`** (`/cook`):
   - For ambitious visual builds, 3D/WebGL/shaders, motion, or pixel-faithful UI recreations requiring multi-round still rendering, side-by-side comparison, and fresh-context critics against a numeric bar.
5. **Companion Frontend Skills**:
   - `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`, `writing-guidelines`.
