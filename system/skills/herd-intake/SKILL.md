---
name: herd-intake
description: >-
  Runs real-data user intake through Panel 3 (Hydrogen) before Neon builds or
  populates website/app content, eliminating fake MOCK data. Use via /herd-intake
  or whenever the user asks to replace mocks with real personal/business data or
  fill site copy/content interactively.
---

# Herd Real-Data Intake Loop (`/herd-intake`)

Replaces generic placeholder/mock content (`Lorem ipsum`, `Acme Corp`, fake testimonials/metrics/bios) with verified user data via a clean **Neon -> Hydrogen Interactive Form -> Neon Fan-Out -> Panel 4 Anti-Mock Audit** pipeline.

> **When Neon triggers `/herd-intake` vs asks inline**: Neon chooses dynamically. For 2–4 simple facts, Neon can ask directly in Panel 1. Use this full Panel 3 Hydrogen intake pipeline whenever replacing substantial mock site/app copy or collecting multi-section business/personal data interactively.

## 4-Step Pipeline

### Step 1: Audit Mock Slots & Dispatch Intake (Panel 1 — Neon)
1. Check existing verified identity/intake facts first via `herd-ctl memory recall "Studio Profile"` (and `~/Documents/Obsidian Vault/01 - Identity & Brand/Studio Profile.md`) so the user never has to re-enter already known details.
2. Scan the target project files for every remaining content/data slot currently mocked or missing (company/brand info, bio, offer, pricing, metrics, testimonials, links, media, tone, language).
3. Write a structured field specification to `.herd/intake/<slug>-schema.md` grouping questions into logical sections (e.g. Identity, Value Prop, Case Studies/Projects, Social Proof, Contact/CTA) and marking required vs optional fields.
4. Dispatch to Panel 3 (Hydrogen):
   ```sh
   herd-ctl dispatch-intake <slug> --cwd "$PWD" --schema .herd/intake/<slug>-schema.md --wait
   ```

### Step 2: Run Interactive Form / Q&A (Panel 3 — Hydrogen Executor)
1. Read `.herd/intake/<slug>-req.md` and the referenced schema.
2. Check lock on `.herd/intake/<slug>-answers.json,.herd/intake/<slug>-answers.md,.herd/intake/<slug>-form.html` (automatically acquired by `dispatch-intake`).
3. Collect real answers from the user directly in Panel 3:
   - Present concise, numbered, grouped questions cleanly in the terminal (or for >12 rich fields, generate a zero-dependency local HTML intake form `.herd/intake/<slug>-form.html` that exports/downloads JSON and read the saved JSON path).
   - **Anti-Mock Gate**: Reject or re-prompt if any required answer is still `"TBD"`, `"placeholder"`, `"lorem"`, or empty — mark genuinely unknown metrics as explicitly omitted rather than inventing numbers!
4. Write normalized outputs:
   - `.herd/intake/<slug>-answers.json` (structured key/value pairs)
   - `.herd/intake/<slug>-answers.md` (human-readable summary)
5. Commit to Git, release lock, and report back to Neon:
   ```sh
   herd-ctl git-record --cwd "$PWD" --role executor --task "intake-<slug>" --files ".herd/intake/<slug>-answers.json,.herd/intake/<slug>-answers.md" --summary "collect verified user intake for <slug>"
   herd-ctl lock release --cwd "$PWD" --task "intake-<slug>"
   hc send <caller_id> "Intake <slug> complete. Answers: .herd/intake/<slug>-answers.json"
   ```

### Step 3: Update Memory & Fan Out Real Content (Panel 1 — Neon)
1. Read `.herd/intake/<slug>-answers.json` and append the verified facts to `.herd/MEMORY.md` (`## 1. Verified Project & User Data`).
2. Promote durable owner/brand/project facts into Studio Obsidian Vault (`herd-ctl memory learn --kind intake --title "<slug>" --body "..." --project <name>` + `herd-ctl memory sync --cwd "$PWD"`).
3. Lock target content/UI files (`herd-ctl lock acquire --owner neon-internal ...`) and replace every mock across pages/components using verified data + `inspo` / `design-taste-frontend` / `impeccable` / `writing-guidelines`.
4. Commit with `herd-ctl git-record --cwd "$PWD" --role orchestrator --files ... --summary "populate <slug> with verified user data"`.

### Step 4: Anti-Mock Verification (Panel 4 — Claude Reviewer)
1. Dispatch independent review:
   ```sh
   herd-ctl dispatch-review --cwd "$PWD" --scope "Verify zero leftover mocks/placeholders and factual fidelity to .herd/intake/<slug>-answers.json" --wait
   ```
2. Panel 4 checks git diff, runs `npx impeccable detect` if frontend files changed, verifies no fabricated stats remain, writes `.herd/reviews/REV-NNN.md`, and records it in Git (`herd-ctl git-record --role reviewer`).
