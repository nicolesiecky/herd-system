# Cook Round Ledger (`cook/ROUNDS.md`)

## Round 1 (`cook/stills/r01/`, `cook/compare/r01/`)
- **Measured Checks**: `impeccable detect`: `0 findings` (after flattening `nested-cards` borders into hairline dividers); `copy-lint.mjs`: `0 FAIL, 1 WARN`; `errors`: `[]`; horizontal overflow `1440/1024/390`: `0 / 0 / 0`.
- **Visual Audit & Changes Made for r02**:
  - Removed bare node numbers inside Vault tab buttons so all 7 repository tabs sit cleanly on a single desktop row and fixed orphan wrapping.
  - Added `min-height: 100svh` desktop rhythm per section so adjacent section headings never peek into `1440x900` viewports.
  - Added dark SVG text halos (`paintOrder="stroke"`) and smart left/right anchors in `VaultExplorer.tsx` so Graphify hub labels remain readable over edges.
  - Added subtle mint-charcoal radial depth glow (`rgba(76, 250, 211, 0.055)`) behind hero topology frame.

## Round 2 (`cook/stills/r02/`, `cook/compare/r02/`)
- **Measured Checks**: `impeccable detect`: `0 findings`; `copy-lint.mjs`: `0 FAIL`; `errors`: `[]`; initial `r02` mobile check caught `overflow390: 110` from nowrap toolbar — fixed via `min-width: 0` grid items and mobile toolbar wrapping (`overflow390: 0` verified).
- **Visual Audit & Changes Made for r03**:
  - Fixed `readPlaybooks()` in `app/scripts/generate-data.mjs` to strip YAML frontmatter and read `<!-- HERD:*:START -->` entries cleanly (eliminating frontmatter tag leakage).
  - Adjusted `Projects.base` table cell padding (`11px 10px`) and `nowrap` on project slugs so the `Verdict` column has clean right margin at `1440px`.
  - Wrapped commit summary column cleanly in `LedgerSection.tsx` and stripped redundant `herd(<role>):` prefixes.
  - Filtered `.d.ts` declaration stubs out of visual top-hub extraction in `generate-data.mjs` so `herd-system` displays real authored code modules (`herd-ctl`, `test-herd-system.mjs`, `generate-data.mjs`).
  - Added `p { text-wrap: pretty; }` typography rule to remove single-word line widows.

## Round 3 (`cook/stills/r03/`, `cook/compare/r03/`)
- **Measured Checks**: `app/scripts/generate-data.mjs` synced with 7 projects, `14,503` Global Graphify nodes (`herd-system`: `11,543` nodes / `11,856` edges), live `64/64` test report (`100.00%`); `impeccable detect`: `0 findings`; `copy-lint.mjs`: `0 FAIL`; `errors`: `[]`; `overflow (1440/1024/390)`: `0 / 0 / 0`.
- **Independent Reviewer**: Superseded before completion due to Codex quota exhaustion (`REV-001` migrated to Claude Sonnet 5.5 High).

## Round 4 (`cook/stills/r04/`, `cook/compare/r04/`)
- **Measured Checks**: `64/64` tests passing (`100.00%`); `impeccable detect`: `0 findings`; `copy-lint.mjs`: `0 FAIL, 2 WARN` (`copy-em-dash`: 3, `copy-stat-strip`: 1); `errors`: `[]`; `overflow (1440/1024/390)`: `0 / 0 / 0`.
- **Independent Reviewer (`REV-001`, Claude Sonnet 5.5 High)**: `CHANGES_REQUESTED` — **Design Score: `7.4 / 10`**.
  - Key findings driving Round 5: strip vendored `gpui-kit.d.ts` pollution from Graphify/Vault counts (`11,303` -> `532` authored nodes), represent empty `resetsAt` telemetry honestly (`n/a` / `TELEMETRY_UNAVAILABLE`), rework hero focal weight + anchored bottom contract bar (eliminating top/bottom dead bands), switch Graphify SVG to two-tier non-colliding hubs with `>= 12px` labels, fix WAI-ARIA tabpanels/roving focus, make test runs hermetic, fit all 12 Skill Matrix rows cleanly inside 900px fold, replace `-` Verdict column, show calm amber exhausted fallback meter, and eliminate em-dashes in rendered UI copy.

## Round 5 (`cook/stills/r05/`, `cook/compare/r05/`)
- **Measured Checks**:
  - Graphify & Obsidian Vault re-synced with `--exclude "*.d.ts"` and `.graphifyignore`: authored `herd-system` graph reduced from `11,543` polluted nodes (`11,823` files) to **`532` authored nodes / `1,076` edges** (`3,487` Global Graphify authored nodes across 7 projects; zero `gpui-kit.d.ts` stubs).
  - Full test matrix (`node tests/run-all.mjs`): **`65/65 passed (100.00%), failed=0`** across 12 hermetic suites (`git status` stays clean after test runs).
  - Browser & Lint gates (`render-round.mjs r05`): `impeccable detect`: **`0 findings`**; `copy-lint.mjs`: **`0 FAIL`** with **`0 copy-em-dash warnings`** (down from 3); `errors`: **`[]`**; horizontal overflow `1440/1024/390`: **`0 / 0 / 0`**.
- **Visual Craft Upgrades Verified Across `S01..S07`**:
  - Hero: added architectural dot-grid + radial hub glow, larger `600x372` topology cards with `>= 12px` typography, honest snapshot timestamp, and anchored bottom contract bar (`herd-ctl bootstrap / lock / dispatch-review / memory sync`).
  - Graph Explorer: two-tier concentric radial layout with curved Bézier links, foreground label layer with zero collisions, full WAI-ARIA `tablist`/`tabpanel` + arrow-key navigation, and live `Synced` (`11-30 · HTML`) column.
  - Skill Matrix & Ledger: all 12 test suites fit cleanly in 1 line inside `1440x900`, nullable AGY `n/a · collector idle` UI handling, muted amber exhausted Codex fallback meter with reset date, 3 concise normalized playbook rules, zero host path leaks in DOM/snapshot.
- **Independent Reviewer (`REV-002`, Claude Sonnet 5.5 High, commit `8e9123c`)**: `CHANGES_REQUESTED`, Design Score **`8.1 / 10`**. Verified all `REV-001` engineering P1s fixed (`502` authored nodes in `herd-system`, `65/65` hermetic tests, `TELEMETRY_UNAVAILABLE` tested); flagged remaining P1 (`Design >= 9.0 / 10`) and `P2-1..P2-5` (panel key allowlist + `$HOME` sanitization, atomic Obsidian export staging, single-source filtered graph counts, unavailable telemetry warning, S02 badge clipping & dead 100svh vertical bands).

## Round 6 (`cook/stills/r06/`, `cook/compare/r06/`)
- **Commits**: `d6958f0` (`REV002-CODE`: addressed `P2-1..P2-5` + Herdr 2x2 workspace stage, 28-hub orbital constellation + cluster legend, unclipped `S02` table) and `98c32a3` (`REV002-FIX`: unclipped `S02` graph toolbar pill & label).
- **Automated Gate (`cook/stills/r06/metrics.json`)**:
  - `HEAD` embedded in build: `98c32a3`
  - Hero `h1`: `"4-panel AI orchestration for local repos"` (`"Space Grotesk", sans-serif`, `61.92px`)
  - Body font: `Inter, sans-serif`
  - Horizontal overflow `1440 / 1024 / 390`: `0 / 0 / 0`
  - `impeccable detect`: `0 findings`
  - `copy-lint --kind software`: `0 FAIL`, `1 WARN` (`copy-stat-strip` table figures only; `0` em-dash warnings)
  - Browser console/page errors: `[]`
- **Verification Matrix**: `65/65 passed (100.00%)`, `failed=0`, `system/check-parity.sh` exit 0, zero `$HOME` leaks in snapshot or JS bundle.
- **Independent Reviewer (`REV-003`, Gemini 4 Carbon High fallback after Claude 3P 5h quota cap, commit `e2a9ddb`)**: `CHANGES_REQUESTED`, Design Score **`8.8 / 10`**. Verified all `REV-002` `P2-1..P2-5` fixed (`65/65` hermetic tests, zero `$HOME` leaks, `0` impeccable findings); flagged 1 `P1` (`r06` micro-craft `8.8 -> >=9.0`: `.workspace-hub-pill` `gapY` clearance, `1024px` pane-header/toggle wrapping, identifier truncation in `S02`), `P2-1..P2-2` (`--backend` failover edge cases + auto-reap & `Herd-Agent` attribution), and `Nit-1..3`.

## Round 7 (`cook/stills/r07/`, `cook/compare/r07/`)
- **Commits**: `5fcc834` (`REV003-FIX`: addressed `REV-003` `P1`, `P2-1`, `P2-2`, `Nit-1..3`, added `cli.dispatch_review_backend_failover_and_agent_attr` -> `66/66`) and `ee4989e` (`REV003-FIX-2`: refined `S04` `.spec-strip` tablet spacing).
- **Automated Gate & Geometry (`cook/stills/r07/metrics.json`)**:
  - `HEAD` embedded in build: `ee4989e`
  - Hero `h1`: `"4-panel AI orchestration for local repos"` (`"Space Grotesk", sans-serif`, `61.92px`)
  - Body font: `Inter, sans-serif`
  - Horizontal overflow `1440 / 1024 / 390`: `0 / 0 / 0`
  - `.workspace-hub-pill` clearance (`topClearance` / `botClearance`): `14.7px / 14.7px` at `1440x900` (computed across `r07` stage; pane header heights uniform `19.7px` @ `1440` and `16.3px` @ `1024`, `.pulse-toggle` `36px`)
  - Reconciled authored Global Graphify total: `3,428` (`= 502 + 1,469 + 432 + 408 + 329 + 224 + 64`)
  - `impeccable detect`: `0 findings`
  - `copy-lint --kind software`: `0 FAIL`, `1 WARN` (`copy-stat-strip` table figures only; `0` em-dash warnings)
  - Browser console/page errors: `[]`
- **Verification Matrix**: `66/66 passed (100.00%)`, `failed=0`, `system/check-parity.sh` exit 0, zero `$HOME` leaks in snapshot or JS bundle.
- **Independent Reviewer (`REV-004`, Gemini 4 Carbon High fallback, commit `3b82ff9`)**: `CHANGES_REQUESTED`, Design Score **`9.2 / 10`** (UI Design Gate **`>= 9.0 / 10` PASSED**; confirmed `14.7px` `.workspace-hub-pill` clearance, uniform single-line `1024px` pane headers & `Pause pulses`, clean `S02` truncation & `3,428` node reconciliation; flagged `[P1-1]` `repo_top` scoping for `infer_git_record_agent` + test `HC_TERMINAL_ID` isolation, fixed in `f43ce75`).
- **Independent Reviewer (`REV-005`, `--ultra` Claude Opus 5.5 High, commit `7d32718`)**: `CHANGES_REQUESTED`, Design Score **`9.0 / 10`** (Release-Gate UI Design **`>= 9.0 / 10` PASSED**; verified `f43ce75` fix + security boundaries + 0 host path/secret leaks; caught bootstrap-era `select_next_dispatch` `None` `used_pct` crash under `TELEMETRY_UNAVAILABLE`, `[P2-1]` live-coupled test, and `[P2-2]` hero panel error/blocked count, all fixed in `2e29521`).
- **Independent Reviewer (`REV-006`, Claude Sonnet 5.5 High confirmation gate on `2e29521`, commit `86de747`)**: **`APPROVE`** (`P0: 0`, `P1: 0`, `P2: 0`, `Nit: 3`), Design Score **`9.0 / 10`** (carried from `REV-005`). Confirmed `REV-005` mutation repro (pre-fix `7d32718` crashes -> `2e29521` passes cleanly), `prebuild` clean build, parity OK, and **`68/68` (`100.00%`)** directly inside Panel 4 (`t1s`).
