# Curated Anti-Hype Skill, MCP & Plugin Toolbox

Neon selects ONLY the skills and tools needed for the current task (thanks to progressive disclosure, unused skills cost negligible tokens).

## 1. Orchestration & Real Data (Herd Core)
| Skill | Owner | Purpose |
|---|---|---|
| `herd-orchestrator` | Panel 1 (Neon) | Adaptive routing, `.herd/` ledger, Git commits, usage pacing, review loop |
| `herd-architect` | Panel 2 (Carbon High) | System architecture, DB security audits, hard bug RCA, plan critique |
| `herd-executor` | Panel 3 (Hydrogen) | Small standalone disjoint tasks (tests, docs, components, scripts, fixes) |
| `herd-reviewer` | Panel 4 (Claude 5.5 / Codex opt.) | Strictly independent diff/test/security/design review (`Sonnet` / `--ultra Opus`) |
| `herd-new` | Any (`/herd-new`) | Spawns a 2×2 4-panel Herd Space (or Git worktree Space) with Git + `.herd/` |
| `herd-intake` | Neon -> Hydrogen | Collects real user/business data instead of fake MOCK placeholders |

## 2. Frontend, Visual Craft, Design & Copy
| Skill / MCP / Tool | Best Used For |
|---|---|
| `inspo` MCP | Layout macrostructure, reference screens, design system discovery (both `agy` & `codex`) |
| `Figma` MCP | Extracting specs, tokens, and assets when working from Figma files |
| `design-taste-frontend` | Intentional art direction, typography hierarchy, anti-slop layout discipline |
| `impeccable` + `npx --yes impeccable detect src/` | UI polish, UX critique, and 60+ deterministic anti-pattern checks |
| `cook` (`/cook`) | Long autonomous visual iteration (3D/WebGL, shaders, video/motion, pixel-faithful UI vs references) |
| `web-design-guidelines` | Web interface accessibility & UX compliance audits |
| `writing-guidelines` | Documentation and product prose clarity/voice |
| `vercel-react-best-practices` & `vercel-composition-patterns` | React/Next.js performance and scalable component composition |

## 3. Live Browser Automation & E2E Verification
| Skill / Tool | Best Used For |
|---|---|
| `agent-browser` (Vercel Labs) + local `agent-browser` / `playwright` | Real headless/interactive browser snapshots (`@ref`), clicking flows, form testing, console/DOM checks |

## 4. Database, Backend & MCP Engineering
| Skill | Best Used For |
|---|---|
| `supabase-postgres-best-practices` | Postgres schema design, indexes, RLS policies, locks, query performance, safe migrations |
| `mcp-builder` (Anthropic) | Designing and building clean, spec-compliant MCP servers |

## 5. Engineering Discipline & Root-Cause Debugging
| Skill | Best Used For |
|---|---|
| `systematic-debugging` (Obra) | Hypothesis-driven root-cause tracing before patching tricky bugs |
| `tdd` (Matt Pocock) | Red-green-refactor behavior tests when writing critical business logic |
| `verification-before-completion` (Obra) | Proving every claim with fresh post-edit command execution & exit codes |

## 6. Security & Differential Auditing
| Skill | Best Used For |
|---|---|
| `differential-review` (Trail of Bits) | Security-focused git diff & PR auditing (trust boundaries, regressions, missing guards) |
| `sharp-edges` (Trail of Bits) | Catching dangerous API defaults, footguns, crypto/auth misuse, unsafe parsers |

## 7. Code Intelligence, Token Savings & Obsidian Studio Memory
| Tool / MCP | Surface | Best Used For |
|---|---|---|
| **Colab G4 Maya Overflow** (`herd-ctl colab`, `system/colab-maya/`) | Local CLI (`claude`/`codex` via SSH loopback) | Optional quota overflow running pinned Project Maya `v1.1.87` on Google Colab G4 (`minimax-xs/s` Vision, `glm53-flash-m/l`, `glm53-744b`) with Bearer auth & idle auto-stop |
| `codebase-memory-mcp` (`~/.local/bin/codebase-memory-mcp`) | Antigravity & Codex (MCP, 17 tools) | **Primary live code graph**: index repo once and query `search_graph`, `trace_path`, `get_file_outline`, `detect_changes` instead of blindly grepping/reading whole directories |
| `graphify` CLI (`uv`) + `herd-ctl memory` / `herd-ctl graph-obsidian` | CLI + Studio Second-Brain | **0-token Tree-sitter Obsidian & Global Graphify**: syncs project hubs (`02 - Projects/<name>`), exports code graphs (`99 - Code Graphs/<name>` + `graph.canvas`), registers `~/.graphify/global-graph.json`, and queries `herd-ctl memory recall` |

## 8. Office Documents & Knowledge Bases
| Skill / Plugin | Surface | Best Used For |
|---|---|---|
| `pdf`, `docx`, `xlsx`, `pptx` (Anthropic) | Antigravity (`agy`) | Generating, parsing, transforming PDF, Word, Excel, and PowerPoint files cleanly |
| `pdf`, `documents`, `spreadsheets`, `presentations` | Codex (native plugins) | Built-in Codex document engines (no duplicate skills symlinked in `~/.codex/skills/`) |
| `obsidian-markdown` & `obsidian-bases` (Steph Ango / `obsidianmd`) | Both | Editing Obsidian vaults (wikilinks, callouts, properties, embeds) and YAML `.base` views (`Projects.base`, `Lessons.base`) |

---

## Intentionally Skipped (Anti-Hype Filter)
- **Always-on `graphify` hooks / duplicate `graphify-mcp`**: superseded by `codebase-memory-mcp` (pure C, ~24–32% vs ~9% active-coding token reduction); `graphify` is kept strictly as a CLI exporter for Obsidian Vault & visual graphs.
- **`GitNexus` / `Serena` / `code-review-graph`**: skipped to avoid PolyForm Noncommercial licensing (`GitNexus`), heavier per-language LSP setup (`Serena`), and Python redundancy (`code-review-graph` overlaps `codebase-memory-mcp`'s `detect_changes` + blast radius).
- **Full `obra/superpowers` bundle**: its rigid brainstorming/subagent hooks overlap and fight Herd's 4-panel orchestration (`systematic-debugging` and `verification-before-completion` were cherry-picked instead).
- **Generic PR/code review wrappers**: benchmarks show raw frontier models (`Claude Sonnet/Opus 5.5` or `Codex` + Trail of Bits `differential-review`/`sharp-edges`) outperform verbose formatting wrappers.
- **`mattpocock/skills@grill-me`**: already ships built-in as Antigravity's `/grill-me` slash command.
- **`caveman` token-compression pidgin**: hurts Polish prose, UX copywriting, and natural user intake clarity.
- **Unauthenticated SaaS OAuth plugins in Codex** (Slack/Asana/Linear/ClickUp): left unconfigured unless explicitly requested, keeping noise and attack surface minimal.
