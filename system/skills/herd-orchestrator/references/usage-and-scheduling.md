# Live Usage Monitoring, 5h-Window Pacing & Round-Robin Scheduler

## 1. Checking Live Usage (`herd-ctl usage`)
Reads live Antigravity (`agy`) and optional Codex quota records produced by Omarchy's collectors (`/usr/share/omarchy/bin/omarchy-agent-usage-update`). When `policy.reviewer_backend` is `"claude"` (default) or `"gemini"`, Codex caps do NOT pause AGY scheduling; Anthropic Claude tokens via AGY should still be conserved by routing standard iterations to Sonnet 5.5 and saving Opus 5.5 (`--ultra`) for final release gates:

```sh
herd-ctl usage --refresh        # fetches fresh limits + computes pacing verdict
herd-ctl usage --json
```

### Pacing States
| State | Trigger | Orchestrator Action |
|---|---|---|
| `GREEN` | Under soft caps and burn rate within linear 5h budget (~19–20%/hr) | Normal 4-panel orchestration across queued projects |
| `TELEMETRY_UNAVAILABLE` | Empty `resetsAt` with `0.0%` reported (fail-open unless `todayTotalTokens >= 40,000,000`) | Warn in `schedule tick`, display `n/a`, fail open while escalating to `PACE` above the 40M token fallback cap |
| `PACE` | Above soft cap (`agy_5h >= 80%`, `agy_weekly >= 85%`, or `codex >= 80%` when `reviewer_backend=codex`), >20% ahead of linear 5h pace, or unavailable telemetry >= 40M tokens | Throttle parallel fan-out; run max 1 concise round per tick; prefer lighter tasks |
| `HOLD_UNTIL_RESET` | Hard cap reached (`agy_5h >= 92%`, `agy_weekly >= 95%`, or `codex >= 92%` when `reviewer_backend=codex`) | Stop dispatching new turns until `resetsAt`; log state cleanly and resume on next window |

## 2. Multi-Project Round-Robin Queue (`herd-ctl queue` & `herd-ctl schedule`)
Config lives at `$HOME/.config/herd/scheduler.json`.

```sh
# Register projects with optional time-slice / budget share
herd-ctl queue project-add web-app ~/projects/web-app --slice-hours 2 --space web-app
herd-ctl queue project-add api-service ~/projects/api-service --slice-hours 2 --space api-service

# Queue tasks for round-robin execution
herd-ctl queue add --project web-app --role orchestrator --title "Refresh copy" --prompt "Run /herd-intake for web-app"
herd-ctl queue add --project api-service --role reviewer --title "Security audit" --prompt "Audit API routes" --ultra

# Inspect schedule and dry-run next tick
herd-ctl schedule status --refresh
herd-ctl schedule tick --dry-run --refresh

# Run one scheduling tick manually
herd-ctl schedule tick --refresh
```

## 3. Background Timer (`systemd --user`)
Install an optional periodic user timer (never forces itself enabled unless `--start` is passed):
```sh
herd-ctl schedule daemon-install --interval-min 15
systemctl --user enable --now herd-scheduler.timer
```
Each tick checks live AGY/Codex quota first, skips any panel that is currently `working` or `blocked`, dispatches the next queued task for the current round-robin project, and rotates the cursor so every project receives fair usage slices without blowing the 5h window early.
