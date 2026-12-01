# Independent Review (`REV-NNN`)

- **Reviewer**: Claude (`claude-sonnet-5-5-high` default | `claude-opus-5-5-high` `--ultra` | optional `codex`/`gemini`)
- **Date**: `<timestamp>`
- **Target Scope / Ref**: `<git commit / diff range / scope>`
- **Request Brief**: `.herd/reviews/REQ-NNN.md`

## Verdict
`APPROVE` | `CHANGES_REQUESTED` | `BLOCKED`

## Independent Verification Run
| Command | Exit Code | Key Output / Evidence |
|---|---|---|
| `<command>` | `<0/1>` | `<summary>` |

## Findings (Ordered by Severity)
> Format: `[P0|P1|P2|Nit] <file:line> — <issue>` + why it matters + concrete fix required.

- _No findings (or list findings below)._

## Design, Architecture & Security Opinion
<unbiased independent assessment — what works, what is fragile, and whether MAX->ULTRA escalation is recommended>
