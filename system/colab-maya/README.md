# Herd Colab G4 Multi-Model Maya Adapter

Modernized Cloud GPU overflow adapter running pinned `mw00/project-maya` **`v1.1.87`** (`56b14788730f721534d3f7652aadf01062c7a63d`) on Google Colab **G4** (`NVIDIA RTX PRO 6000 Blackwell`, `95.6 GiB VRAM`, `176 GiB RAM`, `236 GB` `/content` disk, `~10.05 CU/hr`).

## Presets (`presets.json`)

| Preset | Model | Size | Vision | Parallel | Notes |
|---|---|---:|---|---:|---|
| `minimax-xs` | MiniMax M3.1 Flash · Maya-XS | 93.0 GB | Yes | 4 | ~78.4 tok/s @ 256K, fastest multimodal UI/code review |
| `minimax-s` | MiniMax M3.1 Flash · Maya-S | 122.0 GB | Yes | 4 | ~48.6 tok/s @ 256K, higher precision multimodal |
| `glm53-flash-m` | GLM-5.3-Flash · Maya-M | 116.0 GB | No | 4 | Tool-call & frontend tuned, supports DFlash2 |
| `glm53-flash-m-derisked` | GLM-5.3-Flash · Maya-M-Derisked | 116.0 GB | No | 4 | Refusal-reduced (`--uncensored`), SHA256-verified |
| `glm53-flash-l` | GLM-5.3-Flash · Maya-L | 156.3 GB | No | 4 | Default flagship (99.2% FP8 accuracy), supports DFlash2 |
| `glm53-744b` | GLM-5.3 (744B) · Maya-XS | 170.0 GB | No | 1 | Full 744B MoE fits 271.6 GiB RAM+VRAM pool |

## Security & Cost Controls

- Pinned upstream Project Maya commit (`v1.1.87` SHA verification) and Maya SHA256 manifest checks.
- Random per-session Bearer API key (`sk-colab-...`) saved only to `0600` `~/.config/herd/colab-maya/<session>.json` and passed to `serve/server.py --api-key`.
- Strict loopback SSH port-forward (`127.0.0.1:18100 -> 127.0.0.1:8090`, avoiding Colab's reserved port `8080`).
- Scoped PID shutdown (`/content/maya-server.pid`, local `.tunnel.pid`, `.watchdog.pid` — never blind `pkill -f`).
- Idle watchdog (`--idle-mins`, default `30`) automatically runs `colab stop -s <session>` after inactivity so G4 CU quota is not burned overnight.

## Usage

```bash
# 1. Authenticate Google Colab CLI interactively (once per machine):
colab new --help   # or follow `colab` OAuth prompt when creating first session

# 2. List available presets:
herd-ctl colab presets

# 3. Start an explicit billable G4 session (never auto-started silently):
herd-ctl colab start --preset glm53-flash-l --parallel 4 --idle-mins 30

# 4. Connect Claude Code / Codex CLI / Panel 4 failover:
eval "$(herd-ctl colab env --client claude --reveal)"
herd-ctl dispatch-review --backend colab --scope "Audit module"

# 5. Stop tunnel and billable VM when finished:
herd-ctl colab stop --stop-vm
```
