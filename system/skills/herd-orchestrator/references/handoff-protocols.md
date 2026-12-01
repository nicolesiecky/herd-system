# Inter-Panel Handoff & Recovery Protocols

## Normal Dispatch Flow
1. Always check live status before a batch of dispatches:
   ```sh
   herd-ctl status --cwd "$PWD"
   ```
2. Prefer `herd-ctl dispatch-architect`, `herd-ctl dispatch-executor`, and `herd-ctl dispatch-review` over raw `hc send` because they create durable `.herd/` artifacts and enforce lock/neutrality rules.
3. For ad-hoc messages (follow-ups, clarifications), use `herd-ctl send <role> "<message>"`.

## Handling Panel States

| State (`herd-ctl status`) | Meaning | Action |
|---|---|---|
| `idle` | Ready for prompt | Dispatch normally via `herd-ctl` |
| `working` | Currently running another turn | Wait (`hc wait <tid>`) or avoid double-queueing conflicting tasks |
| `blocked` | Agent needs user permission/input | Do NOT `--force`. Inspect `hc read <tid>` and ask the user to resolve it |
| `unmapped` | Terminal missing `herd.role` label | Run `herd-ctl label-current --auto` or re-label manually |

## Fallback When a Panel Is Missing or Unreachable
If a role has no live terminal (e.g., pane was closed) and `label-current --auto` cannot locate it:
- Check `hc ls --all` and `herdr-app ls` first.
- You can launch a temporary helper terminal using the registered `hc` templates:
  - `hc run --bg --name arch-tmp --cwd "$PWD" carbon-architect "..."`
  - `hc run --bg --name exec-tmp --cwd "$PWD" hydrogen-executor "..."`
  - `hc run --bg --name rev-tmp --cwd "$PWD" claude-reviewer "..."`
  - `hc run --bg --name rev-opus-tmp --cwd "$PWD" claude-reviewer-opus "..."`
- Or rebuild a fresh 2×2 workspace with `herd-ctl bootstrap --space <name> --folder "$PWD"`.

## Waiting Discipline
- Never `sleep` in a polling loop.
- Use `--wait` on `herd-ctl` commands or `hc wait <terminal_id>` / `hc wait --children any`.
- Note: `hc wait` defaults to 180s timeout (`reason: timeout` is just a check-in — wait again if the agent is still `working`).
