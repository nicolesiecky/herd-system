# Cook Visual Brief — Herd Control Plane (`app/`)

## References & Visual Target
- `cook/refs/R01-unkey.png` (`unkey-com`): Near-black charcoal ground, sharp hairline framing, asymmetric hero with interactive network/node diagram, clean button contrast.
- `cook/refs/R02-turso.png` (`turso-tech`): Crisp geometric typography scale, deep slate/charcoal surface pairing, `#4cfad3` mint-teal signal restraint.

## Numeric Quality Bar
- **Independent Panel 4 Design Score (Claude Sonnet/Opus 5.5)**: `>= 9.0 / 10` across typography, hierarchy, composition, color restraint, visual craft, responsiveness (`1440`, `1024`, `390`), and anti-slop discipline.
- **Automated Design & Copy Gates**:
  - `npx impeccable detect http://127.0.0.1:<port>/`: `0` findings
  - `design-taste-frontend` `copy-lint.mjs`: `0 FAIL`
  - Headless Chromium: `0` console/page errors, `0` failed requests, `0px` horizontal overflow across `1440x900`, `1024x768`, `390x844`.

## Hard Visual Rules
- Zero violet/lavender hues, zero eyebrow labels above headings, zero `01/02/03` section numbering, zero captions under diagrams/graphics, zero uniform icon-card walls, zero em dashes in visible UI prose.
- Every panel, graph node, commit SHA, test suite, and usage meter comes strictly from real Obsidian Vault / Global Graphify / Herd CLI snapshots (`app/scripts/generate-data.mjs`).
