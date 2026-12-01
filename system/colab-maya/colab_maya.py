#!/usr/bin/env python3
"""Modernized multi-model Colab G4 (RTX PRO 6000 Blackwell) Project Maya adapter."""

from __future__ import annotations

import argparse
import base64
import hmac
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
PRESETS_PATH = HERE / "presets.json"
REMOTE_PID_FILE = "/content/maya-server.pid"


class ColabError(RuntimeError):
    """Structured operational error."""


def load_registry() -> dict[str, Any]:
    return json.loads(PRESETS_PATH.read_text(encoding="utf-8"))


def resolve_preset(name: str, registry: dict[str, Any] | None = None) -> tuple[str, dict[str, Any]]:
    reg = registry or load_registry()
    raw = (name or reg["defaults"]["preset"]).strip()
    key = reg.get("aliases", {}).get(raw.lower(), raw)
    presets = reg["presets"]
    if key not in presets:
        valid = ", ".join(presets.keys())
        raise ColabError(f"Unknown preset '{name}'. Available presets: {valid}")
    return key, presets[key]


def state_dir() -> Path:
    override = os.environ.get("HERD_COLAB_STATE_DIR")
    d = Path(override).expanduser() if override else (Path.home() / ".config" / "herd" / "colab-maya")
    d.mkdir(parents=True, exist_ok=True)
    os.chmod(d, 0o700)
    return d


def active_session_file() -> Path:
    return state_dir() / ".active-session"


def resolve_default_session(explicit: str | None, registry: dict[str, Any]) -> str:
    if explicit and explicit.strip():
        return validate_session_name(explicit)
    env_sess = os.environ.get("HERD_COLAB_SESSION", "").strip()
    if env_sess:
        return validate_session_name(env_sess)
    ptr = active_session_file()
    if ptr.is_file():
        saved = ptr.read_text(encoding="utf-8").strip()
        if saved and session_file(saved).is_file():
            return validate_session_name(saved)
    return validate_session_name(registry["defaults"]["session"])


def set_active_session(session: str) -> None:
    clean = validate_session_name(session)
    ptr = active_session_file()
    fd = os.open(str(ptr), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, f"{clean}\n".encode("utf-8"))
    finally:
        os.close(fd)
    os.chmod(ptr, 0o600)


def open_secure_append(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    os.chmod(path, 0o600)
    return os.fdopen(fd, "ab")


def write_secure_pid(path: Path, pid: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, f"{pid}\n".encode("utf-8"))
    finally:
        os.close(fd)
    os.chmod(path, 0o600)


def validate_session_name(session: str) -> str:
    clean = session.strip()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,47}", clean):
        raise ColabError(
            f"Invalid session name '{session}'. Start with [A-Za-z0-9] and use 1-48 chars of [A-Za-z0-9._-]."
        )
    return clean


def session_file(session: str) -> Path:
    return state_dir() / f"{validate_session_name(session)}.json"


def pid_file(session: str, kind: str) -> Path:
    return state_dir() / f"{validate_session_name(session)}.{kind}.pid"


def log_file(session: str, kind: str) -> Path:
    return state_dir() / f"{validate_session_name(session)}.{kind}.log"


def write_secure_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    tmp = path.with_suffix(".tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, (json.dumps(payload, indent=2) + "\n").encode("utf-8"))
    finally:
        os.close(fd)
    os.replace(tmp, path)
    os.chmod(path, 0o600)


def read_session(session: str) -> dict[str, Any] | None:
    sf = session_file(session)
    if not sf.is_file():
        return None
    try:
        return json.loads(sf.read_text(encoding="utf-8"))
    except ValueError:
        return None


def find_colab_bin() -> str:
    override = os.environ.get("HERD_COLAB_BIN")
    if override:
        return override
    found = shutil.which("colab")
    if found:
        return found
    candidate = Path.home() / ".local" / "bin" / "colab"
    if candidate.is_file() and os.access(candidate, os.X_OK):
        return str(candidate)
    raise ColabError(
        "google-colab-cli ('colab') not found. Install it with: uv tool install google-colab-cli"
    )


def find_ssh_bin() -> str:
    return os.environ.get("HERD_SSH_BIN") or shutil.which("ssh") or "ssh"


def ensure_ssh_key() -> Path:
    override = os.environ.get("HERD_COLAB_SSH_KEY")
    key = Path(override).expanduser() if override else (Path.home() / ".ssh" / "colab_g4_ed25519")
    key.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(key.parent, 0o700)
    if not key.is_file():
        subprocess.run(
            ["ssh-keygen", "-t", "ed25519", "-N", "", "-f", str(key), "-q"],
            check=True,
        )
    os.chmod(key, 0o600)
    return key


def is_pid_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def read_pid(path: Path) -> int | None:
    if not path.is_file():
        return None
    try:
        val = int(path.read_text(encoding="utf-8").strip())
        return val if val > 0 else None
    except ValueError:
        return None


def pid_matches_cmdline(pid: int, expected_tokens: tuple[str, ...]) -> bool:
    if not expected_tokens:
        return True
    proc_cmd = Path(f"/proc/{pid}/cmdline")
    if not proc_cmd.is_file():
        return True
    try:
        raw = proc_cmd.read_bytes().decode("utf-8", errors="replace").replace("\x00", " ")
    except OSError:
        return False
    return all(tok in raw for tok in expected_tokens)


def terminate_scoped_pid(path: Path, expected_tokens: tuple[str, ...] = ()) -> bool:
    pid = read_pid(path)
    if pid == os.getpid():
        path.unlink(missing_ok=True)
        return False
    stopped = False
    if pid and is_pid_alive(pid) and pid_matches_cmdline(pid, expected_tokens):
        try:
            os.kill(pid, signal.SIGTERM)
            for _ in range(10):
                time.sleep(0.15)
                if not is_pid_alive(pid):
                    break
            else:
                os.kill(pid, signal.SIGKILL)
            stopped = True
        except OSError:
            pass
    path.unlink(missing_ok=True)
    return stopped


def generate_api_key() -> str:
    return f"sk-colab-{secrets.token_hex(24)}"


def probe_http(url: str, api_key: str = "", timeout: float = 2.0) -> tuple[int, dict[str, Any] | None]:
    req = urllib.request.Request(url, method="GET")
    if api_key:
        req.add_header("Authorization", f"Bearer {api_key}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                return resp.status, json.loads(raw)
            except ValueError:
                return resp.status, {"raw": raw}
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, None


def build_remote_bootstrap_script(
    *,
    registry: dict[str, Any],
    preset_id: str,
    preset: dict[str, Any],
    remote_port: int,
    parallel: int,
    context: int,
    use_dflash2: bool,
    api_key: str,
    idle_mins: int,
) -> str:
    """Build deterministic headless remote script pinning Project Maya v1.1.87."""
    maya_repo = registry["maya_repo"]
    maya_commit = registry["maya_commit"]
    maya_ref = registry["maya_ref"]
    min_free_gb = int(preset["min_free_gb"])
    engine_mode = preset["engine_mode"]
    idle_unload_s = max(0, int(idle_mins) * 60)

    common_header = f"""#!/usr/bin/env bash
set -euo pipefail
export PATH="/usr/local/cuda/bin:$PATH"
export CUDAToolkit_ROOT="/usr/local/cuda"
export CUDA_HOME="/usr/local/cuda"

MAYA_REPO={shlex.quote(maya_repo)}
MAYA_REF={shlex.quote(maya_ref)}
MAYA_COMMIT={shlex.quote(maya_commit)}
MAYA_DIR="/content/project-maya"
MODELS_DIR="/content/models"
REMOTE_PORT={int(remote_port)}
MIN_FREE_GB={min_free_gb}
API_KEY={shlex.quote(api_key)}
PID_FILE={shlex.quote(REMOTE_PID_FILE)}
LOG_FILE="/content/maya-server.log"

mkdir -p "$MODELS_DIR"

# Stop prior Herd-managed Maya server cleanly by PID file only
if [ -f "$PID_FILE" ]; then
  old_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
    kill "$old_pid" 2>/dev/null || true
    for _ in $(seq 1 20); do
      kill -0 "$old_pid" 2>/dev/null || break
      sleep 0.5
    done
    kill -9 "$old_pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
fi

# Verify disk headroom before downloading huge weights
free_gb="$(df -BG --output=avail /content | tail -n1 | tr -dc '0-9')"
if [ -z "$free_gb" ]; then
  free_gb=0
fi

# Pin Project Maya to audited commit SHA ({maya_ref})
need_clone=1
if [ -d "$MAYA_DIR/.git" ]; then
  cur_sha="$(git -C "$MAYA_DIR" rev-parse HEAD 2>/dev/null || true)"
  if [ "$cur_sha" = "$MAYA_COMMIT" ]; then
    need_clone=0
  fi
fi

if [ "$need_clone" -eq 1 ]; then
  rm -rf "$MAYA_DIR"
  mkdir -p "$MAYA_DIR"
  git -C "$MAYA_DIR" init -q
  git -C "$MAYA_DIR" remote add origin "$MAYA_REPO"
  git -C "$MAYA_DIR" fetch --depth 1 origin "$MAYA_COMMIT"
  git -C "$MAYA_DIR" checkout -q --detach FETCH_HEAD
fi

verified_sha="$(git -C "$MAYA_DIR" rev-parse HEAD)"
if [ "$verified_sha" != "$MAYA_COMMIT" ]; then
  echo "Pinned commit mismatch: expected $MAYA_COMMIT, got $verified_sha" >&2
  exit 1
fi
"""

    if engine_mode == "maya-setup":
        maya_id = preset["maya_id"]
        keep_prefix = preset["model_name"]
        setup_flags = [
            "--setup",
            "--yes",
            "--plain",
            "--download-model",
            "--no-start",
            "--model",
            maya_id,
            "--models-dir",
            "/content/models",
            "--context",
            str(int(context)),
            "--host",
            "127.0.0.1",
            "--port",
            str(int(remote_port)),
        ]
        if parallel > 1 and preset.get("max_parallel", 1) > 1:
            setup_flags.extend(["--parallel", str(int(parallel))])
        if use_dflash2 and preset.get("supports_dflash2"):
            setup_flags.extend(["--draft", "dflash2"])
        setup_cmd = " ".join(shlex.quote(x) for x in setup_flags)

        body = f"""
if [ "$free_gb" -lt "$MIN_FREE_GB" ]; then
  echo "[colab-maya] Free disk ($free_gb GB) < target ($MIN_FREE_GB GB); reclaiming unused model dirs..."
  for d in "$MODELS_DIR"/*; do
    [ -d "$d" ] || continue
    base="$(basename "$d")"
    case "$base" in
      {shlex.quote(keep_prefix)}*|dflash2) ;;
      *) rm -rf "$d" ;;
    esac
  done
  free_gb="$(df -BG --output=avail /content | tail -n1 | tr -dc '0-9')"
  if [ "${{free_gb:-0}}" -lt "$MIN_FREE_GB" ]; then
    echo "Insufficient /content disk space: ${{free_gb:-0}} GB free, need $MIN_FREE_GB GB for {maya_id}" >&2
    exit 2
  fi
fi

cd "$MAYA_DIR"
./maya.sh {setup_cmd}

CFG_PATH="$("$MAYA_DIR/.venv/bin/python" - "$MAYA_DIR" {shlex.quote(maya_id)} <<'PY'
import json, sys
from pathlib import Path
root, target = Path(sys.argv[1]), sys.argv[2].lower()
sys.path.insert(0, str(root / "tools"))
import maya_quants as Q

fam_key = Q.resolve(target)
cands = sorted(
    p for p in root.glob("maya-*.json")
    if not p.name.endswith(".shared-settings.json")
)
chosen = None
if fam_key:
    stem = Q.config_stem(*fam_key)
    if stem and (root / f"{{stem}}.json").is_file():
        chosen = root / f"{{stem}}.json"
if chosen is None and cands:
    chosen = max(cands, key=lambda p: p.stat().st_mtime)
if chosen is None:
    raise SystemExit("No maya-*.json config produced by maya.sh --setup")
cfg = json.loads(chosen.read_text(encoding="utf-8-sig"))
cfg["host"] = "127.0.0.1"
cfg["port"] = {int(remote_port)}
cfg["parallel"] = {int(parallel)}
if {idle_unload_s} > 0:
    cfg["idle_unload_s"] = {idle_unload_s}
chosen.write_text(json.dumps(cfg, indent=2) + "\\n", encoding="utf-8")
print(chosen)
PY
)"

nohup "$MAYA_DIR/.venv/bin/python" "$MAYA_DIR/serve/server.py" \\
  --engine maya \\
  --config "$CFG_PATH" \\
  --host 127.0.0.1 \\
  --port "$REMOTE_PORT" \\
  --api-key "$API_KEY" \\
  > "$LOG_FILE" 2>&1 < /dev/null &
echo $! > "$PID_FILE"
echo "STARTED_PID=$(cat "$PID_FILE") CFG=$CFG_PATH"
"""
        return common_header + body

    # Legacy EXL3 uncensored path (pinned v1.1.87 build + scoped PID + Bearer API key)
    hf_repo = preset["hf_repo"]
    hf_rev = preset.get("hf_revision", "main")
    dflash2_url = preset.get("dflash2_url", "")
    model_name = preset["model_name"]
    spec_min_p = preset.get("spec_min_p", "0.95")
    model_dir_name = re.sub(r"[^A-Za-z0-9._-]+", "-", hf_repo)

    body = f"""
if [ "$free_gb" -lt "$MIN_FREE_GB" ]; then
  for d in "$MODELS_DIR"/*; do
    [ -d "$d" ] || continue
    base="$(basename "$d")"
    [ "$base" = {shlex.quote(model_dir_name)} ] || [ "$base" = "dflash2" ] || rm -rf "$d"
  done
  free_gb="$(df -BG --output=avail /content | tail -n1 | tr -dc '0-9')"
  if [ "${{free_gb:-0}}" -lt "$MIN_FREE_GB" ]; then
    echo "Insufficient /content disk space: ${{free_gb:-0}} GB free, need $MIN_FREE_GB GB" >&2
    exit 2
  fi
fi

cd "$MAYA_DIR"
if [ ! -x "$MAYA_DIR/.venv/bin/python" ]; then
  python3 -m venv "$MAYA_DIR/.venv"
fi
"$MAYA_DIR/.venv/bin/pip" install -q --upgrade pip
"$MAYA_DIR/.venv/bin/pip" install -q -r "$MAYA_DIR/requirements.txt" huggingface_hub || \\
  "$MAYA_DIR/.venv/bin/pip" install -q huggingface_hub ninja cmake psutil

if [ ! -x "$MAYA_DIR/build/maya" ]; then
  "$MAYA_DIR/.venv/bin/python" -c 'import setup as S; S.get_llama_cpp()'
  cmake -G Ninja -S "$MAYA_DIR" -B "$MAYA_DIR/build" \\
    -DCMAKE_BUILD_TYPE=Release \\
    -DSTRATA_ENABLE_CUDA=ON \\
    -DCMAKE_CUDA_ARCHITECTURES=120 \\
    -DSTRATA_NATIVE_EXPERTS=ON \\
    -DSTRATA_BUILD_TESTS=OFF \\
    -DCMAKE_CUDA_COMPILER=/usr/local/cuda/bin/nvcc \\
    -DCUDAToolkit_ROOT=/usr/local/cuda \\
    -DSTRATA_GGML_DIR="$MAYA_DIR/third_party/llama.cpp"
  cmake --build "$MAYA_DIR/build" --target maya -j 24
fi

MODEL_DST="$MODELS_DIR/{model_dir_name}"
mkdir -p "$MODEL_DST" "$MODELS_DIR/dflash2"
if [ -n {shlex.quote(dflash2_url)} ] && [ ! -f "$MODELS_DIR/dflash2/GLM-5.3-Flash-DFlash2-Q4_K_M.gguf" ]; then
  curl -fSL -o "$MODELS_DIR/dflash2/GLM-5.3-Flash-DFlash2-Q4_K_M.gguf.tmp" {shlex.quote(dflash2_url)}
  mv -f "$MODELS_DIR/dflash2/GLM-5.3-Flash-DFlash2-Q4_K_M.gguf.tmp" "$MODELS_DIR/dflash2/GLM-5.3-Flash-DFlash2-Q4_K_M.gguf"
fi

if [ ! -f "$MODEL_DST/pack/.packed_ok" ]; then
  HF_XET_HIGH_PERFORMANCE=1 "$MAYA_DIR/.venv/bin/python" - {shlex.quote(hf_repo)} {shlex.quote(hf_rev)} "$MODEL_DST" <<'PY'
import sys
from huggingface_hub import snapshot_download
snapshot_download(repo_id=sys.argv[1], revision=sys.argv[2], local_dir=sys.argv[3], max_workers=8)
PY
  rm -rf "$MODEL_DST/pack"
  "$MAYA_DIR/.venv/bin/python" "$MAYA_DIR/tools/exl3_pack.py" --model "$MODEL_DST"
  touch "$MODEL_DST/pack/.packed_ok"
fi

"$MAYA_DIR/.venv/bin/python" - "$MODEL_DST/pack" {int(context)} {shlex.quote(spec_min_p)} {shlex.quote(model_name)} {int(remote_port)} {int(parallel)} {idle_unload_s} {shlex.quote("1" if use_dflash2 else "0")} <<'PY'
import json, sys
pack, ctx, spec_p, mname, rport, par, idle_s, dflash = (
    sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4], int(sys.argv[5]), int(sys.argv[6]), int(sys.argv[7]), sys.argv[8] == "1"
)
args = ["--glm-pack", pack, "--max-context", str(ctx), "--vram-reserve-mib", "200", "--glm-ram-resident"]
if dflash:
    args += ["--dflash", "/content/models/dflash2/GLM-5.3-Flash-DFlash2-Q4_K_M.gguf", "--spec-min-p", spec_p]
if par > 1:
    args += ["--parallel", str(par)]
args += ["--kv", "k8v4"] if ctx <= 131072 else ["--kv", "int8", "--kv-resident", "20480"]
cfg = {{
    "exe": "/content/project-maya/build/maya",
    "pack": pack,
    "tokenizer": f"{{pack}}/tokenizer",
    "model": mname,
    "model_name": mname,
    "host": "127.0.0.1",
    "port": rport,
    "max_context": ctx,
    "idle_unload_s": idle_s if idle_s > 0 else 0,
    "args": args,
    "env": {{
        "CUDA_DEVICE_ORDER": "PCI_BUS_ID",
        "CUDA_VISIBLE_DEVICES": "0",
        "MAYA_GLM_PCIE_SHARE": "0.00",
        "MAYA_GLM_CPU_LANE": "18",
        "MAYA_GLM_NGRAM_DRAFT": "1",
        "MAYA_GLM_DSA_GRAPHS": "1",
    }},
}}
with open("/content/maya-uncensored.json", "w", encoding="utf-8") as fh:
    json.dump(cfg, fh, indent=2)
PY

nohup "$MAYA_DIR/.venv/bin/python" "$MAYA_DIR/serve/server.py" \\
  --engine maya \\
  --config /content/maya-uncensored.json \\
  --host 127.0.0.1 \\
  --port "$REMOTE_PORT" \\
  --api-key "$API_KEY" \\
  > "$LOG_FILE" 2>&1 < /dev/null &
echo $! > "$PID_FILE"
echo "STARTED_PID=$(cat "$PID_FILE") CFG=/content/maya-uncensored.json"
"""
    return common_header + body


def open_ssh_tunnel_bg(
    session: str,
    local_port: int,
    remote_port: int,
    colab_bin: str,
    ssh_bin: str,
    key_path: Path,
) -> int:
    pf = pid_file(session, "tunnel")
    existing = read_pid(pf)
    if existing and is_pid_alive(existing):
        return existing

    lf = log_file(session, "tunnel")
    proxy_cmd = f"{shlex.quote(colab_bin)} ssh --proxy-mode -s {shlex.quote(session)} -i {shlex.quote(str(key_path))}"
    cmd = [
        ssh_bin,
        "-N",
        "-L",
        f"127.0.0.1:{int(local_port)}:127.0.0.1:{int(remote_port)}",
        "-i",
        str(key_path),
        "-o",
        f"ProxyCommand={proxy_cmd}",
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=/dev/null",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "ServerAliveInterval=20",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ConnectTimeout=20",
        "root@colab",
    ]
    with open_secure_append(lf) as logf:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=logf,
            stderr=logf,
            start_new_session=True,
        )
    write_secure_pid(pf, proc.pid)
    return proc.pid


def start_watchdog_bg(session: str, idle_mins: int) -> int | None:
    if idle_mins <= 0:
        return None
    wf = pid_file(session, "watchdog")
    terminate_scoped_pid(wf, expected_tokens=("colab_maya", "watchdog"))
    lf = log_file(session, "watchdog")
    with open_secure_append(lf) as logf:
        proc = subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "watchdog", "--session", session, "--idle-mins", str(idle_mins)],
            stdin=subprocess.DEVNULL,
            stdout=logf,
            stderr=logf,
            start_new_session=True,
        )
    write_secure_pid(wf, proc.pid)
    return proc.pid


def cmd_presets(args: argparse.Namespace) -> int:
    reg = load_registry()
    if args.json:
        print(json.dumps(reg, indent=2))
        return 0
    print(f"Pinned Project Maya: {reg['maya_ref']} ({reg['maya_commit'][:12]})")
    g4 = reg["g4_specs"]
    print(
        f"Target Hardware: {g4['gpu']} · {g4['vram_gib']} GiB VRAM · {g4['ram_gib']} GiB RAM · "
        f"{g4['disk_gb']} GB disk · {g4['cu_per_hour']} CU/hr"
    )
    print()
    for pid, meta in reg["presets"].items():
        vis = "vision" if meta.get("vision") else "text  "
        df2 = "dflash2" if meta.get("supports_dflash2") else "mtp    "
        print(
            f"- {pid:22s} | {meta['size_gb']:5.1f} GB | par={meta['default_parallel']} | "
            f"ctx={meta['default_context']:6d} | {vis} | {df2} | {meta['label']}"
        )
    return 0


def cmd_start(args: argparse.Namespace) -> int:
    reg = load_registry()
    preset_id = args.preset
    if args.uncensored and preset_id == reg["defaults"]["preset"]:
        preset_id = "glm53-flash-m-derisked"
    preset_key, preset = resolve_preset(preset_id, reg)

    session = validate_session_name(args.session or reg["defaults"]["session"])
    local_port = int(args.port or reg["defaults"]["local_port"])
    remote_port = int(args.remote_port or reg["defaults"]["remote_port"])
    idle_mins = int(args.idle_mins if args.idle_mins is not None else reg["defaults"]["idle_mins"])
    parallel = int(args.parallel if args.parallel is not None else preset["default_parallel"])
    context = int(args.context if args.context is not None else preset["default_context"])
    use_dflash2 = bool(args.dflash2 and preset.get("supports_dflash2"))

    if remote_port == 8080:
        raise ColabError("Port 8080 is reserved by Google Colab runtime proxy. Use 8090 or another port.")
    if parallel < 1 or parallel > int(preset.get("max_parallel", 1)):
        raise ColabError(
            f"Preset '{preset_key}' allows --parallel 1..{preset.get('max_parallel', 1)} (requested {parallel})."
        )

    if not args.yes and sys.stdin.isatty():
        cu = preset.get("cu_per_hour", 10.05)
        reply = input(
            f"Launch Colab G4 VM session '{session}' with {preset['label']} (~{cu} CU/hr, idle auto-stop {idle_mins}m)? [y/N] "
        ).strip().lower()
        if reply not in ("y", "yes"):
            print("Aborted cleanly (no Colab VM started).")
            return 0

    colab_bin = find_colab_bin()
    ssh_bin = find_ssh_bin()
    key_path = ensure_ssh_key()
    api_key = generate_api_key()

    existing = read_session(session)
    if existing and existing.get("api_key"):
        # Rotate key on fresh server launch while stopping old local tunnel/watchdog first
        terminate_scoped_pid(pid_file(session, "tunnel"), expected_tokens=("127.0.0.1:",))
        terminate_scoped_pid(pid_file(session, "watchdog"), expected_tokens=("colab_maya", "watchdog"))

    # Create or ensure G4 VM via colab CLI
    subprocess.run([colab_bin, "new", "-s", session, "--gpu", "G4"], check=True)

    remote_script = build_remote_bootstrap_script(
        registry=reg,
        preset_id=preset_key,
        preset=preset,
        remote_port=remote_port,
        parallel=parallel,
        context=context,
        use_dflash2=use_dflash2,
        api_key=api_key,
        idle_mins=idle_mins,
    )
    b64_script = base64.b64encode(remote_script.encode("utf-8")).decode("ascii")
    remote_cmd = (
        f"echo {shlex.quote(b64_script)} | base64 -d > /content/herd-maya-boot.sh && "
        "chmod 700 /content/herd-maya-boot.sh && bash /content/herd-maya-boot.sh"
    )
    subprocess.run(
        [colab_bin, "ssh", "-s", session, "-i", str(key_path), "--", remote_cmd],
        check=True,
    )

    tunnel_pid = open_ssh_tunnel_bg(session, local_port, remote_port, colab_bin, ssh_bin, key_path)

    sess_payload = {
        "session": session,
        "preset": preset_key,
        "maya_ref": reg["maya_ref"],
        "maya_commit": reg["maya_commit"],
        "maya_id": preset["maya_id"],
        "model_name": preset["model_name"],
        "vision": bool(preset.get("vision", False)),
        "parallel": parallel,
        "context": context,
        "dflash2": use_dflash2,
        "local_port": local_port,
        "remote_port": remote_port,
        "idle_mins": idle_mins,
        "base_url_openai": f"http://127.0.0.1:{local_port}/v1",
        "base_url_anthropic": f"http://127.0.0.1:{local_port}",
        "api_key": api_key,
        "tunnel_pid": tunnel_pid,
        "watchdog_pid": None,
        "started_at": datetime.now(timezone.utc).isoformat(),
    }
    write_secure_json(session_file(session), sess_payload)
    set_active_session(session)

    # Start idle watchdog ONLY after session JSON exists on disk (prevents immediate exit race)
    watchdog_pid = start_watchdog_bg(session, idle_mins)
    if watchdog_pid is not None:
        sess_payload["watchdog_pid"] = watchdog_pid
        write_secure_json(session_file(session), sess_payload)

    # Brief wait for tunnel readiness (non-fatal if cold compile/load is still settling unless requested)
    if args.wait:
        deadline = time.time() + float(args.wait_secs)
        models_url = f"http://127.0.0.1:{local_port}/v1/models"
        while time.time() < deadline:
            code, _ = probe_http(models_url, api_key=api_key, timeout=2.0)
            if code == 200:
                break
            time.sleep(2.0)

    if args.json:
        redacted = dict(sess_payload)
        redacted["api_key"] = api_key[:12] + "..."
        print(json.dumps(redacted, indent=2))
    else:
        print(f"Colab G4 session '{session}' ready via loopback {sess_payload['base_url_openai']}")
        print(f"  Preset:     {preset['label']} ({preset['model_name']})")
        print(f"  Pinned:     {reg['maya_ref']} ({reg['maya_commit'][:12]}) · parallel={parallel} · idle={idle_mins}m")
        print(f"  Auth file:  {session_file(session)} (mode 0600)")
        print("  Connect:    herd-ctl colab env --session " + session + " --client claude --reveal")
    return 0


def cmd_tunnel(args: argparse.Namespace) -> int:
    reg = load_registry()
    session = validate_session_name(args.session or reg["defaults"]["session"])
    sess = read_session(session) or {}
    local_port = int(args.port or sess.get("local_port") or reg["defaults"]["local_port"])
    remote_port = int(args.remote_port or sess.get("remote_port") or reg["defaults"]["remote_port"])
    colab_bin = find_colab_bin()
    ssh_bin = find_ssh_bin()
    key_path = ensure_ssh_key()
    pid = open_ssh_tunnel_bg(session, local_port, remote_port, colab_bin, ssh_bin, key_path)
    if sess:
        sess["local_port"] = local_port
        sess["remote_port"] = remote_port
        sess["tunnel_pid"] = pid
        write_secure_json(session_file(session), sess)
    print(f"Tunnel PID {pid}: 127.0.0.1:{local_port} -> {session}:127.0.0.1:{remote_port}")
    return 0


def cmd_stop(args: argparse.Namespace) -> int:
    reg = load_registry()
    session = resolve_default_session(args.session, reg)
    if getattr(args, "skip_watchdog", False):
        wf_stopped = False
        pid_file(session, "watchdog").unlink(missing_ok=True)
    else:
        wf_stopped = terminate_scoped_pid(pid_file(session, "watchdog"), expected_tokens=("colab_maya", "watchdog"))
    tf_stopped = terminate_scoped_pid(pid_file(session, "tunnel"), expected_tokens=("127.0.0.1:",))

    vm_stopped = False
    if args.stop_vm:
        colab_bin = find_colab_bin()
        subprocess.run([colab_bin, "stop", "-s", session], check=False)
        vm_stopped = True

    sf = session_file(session)
    if args.stop_vm:
        sf.unlink(missing_ok=True)
        ptr = active_session_file()
        if ptr.is_file() and ptr.read_text(encoding="utf-8").strip() == session:
            ptr.unlink(missing_ok=True)

    payload = {
        "session": session,
        "tunnel_stopped": tf_stopped,
        "watchdog_stopped": wf_stopped,
        "vm_stopped": vm_stopped,
    }
    if getattr(args, "json", False):
        print(json.dumps(payload, indent=2))
    else:
        print(
            f"Stopped local processes for '{session}' (tunnel={tf_stopped}, watchdog={wf_stopped}, vm_stopped={vm_stopped})."
        )
    return 0


def check_session_status(session: str) -> dict[str, Any]:
    sess = read_session(session)
    if not sess:
        return {
            "session": session,
            "configured": False,
            "tunnel_alive": False,
            "watchdog_alive": False,
            "server_ready": False,
            "auth_enforced": False,
        }
    t_pid = read_pid(pid_file(session, "tunnel")) or sess.get("tunnel_pid")
    w_pid = read_pid(pid_file(session, "watchdog")) or sess.get("watchdog_pid")
    t_alive = is_pid_alive(t_pid)
    w_alive = is_pid_alive(w_pid)
    port = int(sess.get("local_port", 18100))
    base_url = os.environ.get("HERD_MAYA_PROBE_URL") or f"http://127.0.0.1:{port}"
    api_key = str(sess.get("api_key", ""))
    health_code, health_json = probe_http(f"{base_url}/health", api_key=api_key, timeout=2.0)
    models_code, models_json = probe_http(f"{base_url}/v1/models", api_key=api_key, timeout=2.0)
    unauth_code, _ = probe_http(f"{base_url}/v1/models", api_key="", timeout=2.0)

    return {
        "session": session,
        "configured": True,
        "preset": sess.get("preset"),
        "model_name": sess.get("model_name"),
        "maya_ref": sess.get("maya_ref"),
        "maya_commit": sess.get("maya_commit"),
        "local_port": port,
        "parallel": sess.get("parallel", 1),
        "context": sess.get("context", 131072),
        "vision": bool(sess.get("vision", False)),
        "idle_mins": sess.get("idle_mins", 30),
        "tunnel_alive": t_alive,
        "watchdog_alive": w_alive,
        "health_code": health_code,
        "models_code": models_code,
        "server_ready": (models_code == 200),
        "auth_enforced": (models_code == 200 and unauth_code == 401),
        "models": [m.get("id") for m in (models_json or {}).get("data", []) if isinstance(m, dict)]
        if isinstance(models_json, dict)
        else [],
        "server_health": health_json if isinstance(health_json, dict) else None,
        "started_at": sess.get("started_at"),
    }


def cmd_status(args: argparse.Namespace) -> int:
    reg = load_registry()
    session = validate_session_name(args.session or reg["defaults"]["session"])
    st = check_session_status(session)
    if args.json:
        print(json.dumps(st, indent=2))
        return 0
    if not st["configured"]:
        print(f"Colab session '{session}': not started locally.")
        return 0
    print(f"Colab session '{session}': {st['model_name']} ({st['preset']} @ {st['maya_ref']})")
    print(
        f"  Tunnel: {'up' if st['tunnel_alive'] else 'down'} · "
        f"Watchdog: {'active' if st['watchdog_alive'] else 'off'} ({st['idle_mins']}m) · "
        f"API 127.0.0.1:{st['local_port']}: {'ready' if st['server_ready'] else 'unreachable'} "
        f"(Bearer enforced: {st['auth_enforced']})"
    )
    return 0


def cmd_env(args: argparse.Namespace) -> int:
    reg = load_registry()
    session = validate_session_name(args.session or reg["defaults"]["session"])
    sess = read_session(session)
    if not sess:
        raise ColabError(f"No active session state found for '{session}'. Run start first.")
    port = int(sess["local_port"])
    model = str(sess["model_name"])
    key = str(sess["api_key"]) if args.reveal else "<REDACTED_USE_--reveal>"
    if args.client == "claude":
        lines = [
            f"export ANTHROPIC_BASE_URL={shlex.quote(f'http://127.0.0.1:{port}')}",
            f"export ANTHROPIC_AUTH_TOKEN={shlex.quote(key)}",
            f"export ANTHROPIC_MODEL={shlex.quote(model)}",
        ]
    else:
        lines = [
            f"export OPENAI_BASE_URL={shlex.quote(f'http://127.0.0.1:{port}/v1')}",
            f"export OPENAI_API_KEY={shlex.quote(key)}",
            f"export OPENAI_MODEL={shlex.quote(model)}",
        ]
    print("\n".join(lines))
    return 0


def cmd_launch_client(args: argparse.Namespace) -> int:
    reg = load_registry()
    session = resolve_default_session(args.session, reg)
    sess = read_session(session)
    if not sess:
        raise ColabError(
            f"Colab session '{session}' is not started yet.\n"
            f"Run: herd-ctl colab start --preset glm53-flash-l --session {session}"
        )
    st = check_session_status(session)
    if not st["server_ready"]:
        raise ColabError(
            f"Colab Maya endpoint 127.0.0.1:{sess['local_port']} is not ready (status {st['models_code']}).\n"
            f"Reconnect tunnel or start session with: herd-ctl colab status --session {session}"
        )
    if not st.get("auth_enforced"):
        raise ColabError(
            f"Refusing to connect to 127.0.0.1:{sess['local_port']}: endpoint failed Bearer auth check "
            f"(unauthenticated /v1/models must return 401)."
        )

    env = os.environ.copy()
    port = int(sess["local_port"])
    model = str(sess["model_name"])
    api_key = str(sess["api_key"])
    extra = list(args.extra or [])

    if args.client == "claude":
        env["ANTHROPIC_BASE_URL"] = f"http://127.0.0.1:{port}"
        env["ANTHROPIC_AUTH_TOKEN"] = api_key
        env["ANTHROPIC_MODEL"] = model
        cmd = [shutil.which("claude") or "claude", "--model", model, *extra]
    elif args.client == "codex":
        env["OPENAI_API_KEY"] = api_key
        provider_cfg = (
            f'model_providers.colab_maya={{name="Colab Maya",'
            f'base_url="http://127.0.0.1:{port}/v1",'
            f'env_key="OPENAI_API_KEY",wire_api="responses"}}'
        )
        cmd = [
            shutil.which("codex") or "codex",
            "--no-daemon",
            "-c",
            provider_cfg,
            "-c",
            'model_provider="colab_maya"',
            "-c",
            f'model={json.dumps(model)}',
            "-a",
            "never",
            "-s",
            "workspace-write",
            *extra,
        ]
    else:
        raise ColabError(f"Unsupported client '{args.client}'")

    os.execvpe(cmd[0], cmd, env)
    return 0


def cmd_watchdog(args: argparse.Namespace) -> int:
    session = validate_session_name(args.session)
    override_s = os.environ.get("HERD_COLAB_IDLE_SECS")
    idle_limit_s = float(override_s) if override_s else float(max(60, int(args.idle_mins) * 60))
    poll_s = float(os.environ.get("HERD_COLAB_WATCHDOG_POLL_S", "30"))
    last_active = time.monotonic()

    while True:
        sess = read_session(session)
        if not sess:
            return 0
        port = int(sess.get("local_port", 18100))
        base_url = os.environ.get("HERD_MAYA_PROBE_URL") or f"http://127.0.0.1:{port}"
        code, slots = probe_http(f"{base_url}/slots", api_key=str(sess.get("api_key", "")), timeout=2.0)
        busy = False
        if code == 200 and isinstance(slots, list):
            busy = any(bool(s.get("is_processing") or s.get("state") == 1) for s in slots if isinstance(s, dict))
        if busy:
            last_active = time.monotonic()
        elif time.monotonic() - last_active >= idle_limit_s:
            stop_ns = argparse.Namespace(session=session, stop_vm=True, json=False, skip_watchdog=True)
            cmd_stop(stop_ns)
            return 0
        if args.once:
            return 0
        time.sleep(poll_s)


def cmd_set_active_session(args: argparse.Namespace) -> int:
    clean = validate_session_name(args.session)
    if not session_file(clean).is_file():
        raise ColabError(f"Colab session '{clean}' does not exist.")
    set_active_session(clean)
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Colab G4 multi-model Project Maya adapter for Herd")
    sub = p.add_subparsers(dest="action", required=True)

    sp_sa = sub.add_parser("set-active-session", help="Point default launcher at an active session (internal)")
    sp_sa.add_argument("--session", required=True)
    sp_sa.set_defaults(func=cmd_set_active_session)

    sp_pre = sub.add_parser("presets", help="List G4 presets and hardware specs")
    sp_pre.add_argument("--json", action="store_true")
    sp_pre.set_defaults(func=cmd_presets)

    sp_st = sub.add_parser("start", help="Launch Colab G4 VM, Maya server, SSH tunnel, and watchdog")
    sp_st.add_argument("--preset", default="glm53-flash-l")
    sp_st.add_argument("--uncensored", action="store_true", help="Use legacy EXL3 uncensored quant if no preset specified")
    sp_st.add_argument("--session")
    sp_st.add_argument("--port", type=int)
    sp_st.add_argument("--remote-port", type=int)
    sp_st.add_argument("--parallel", type=int)
    sp_st.add_argument("--context", type=int)
    sp_st.add_argument("--idle-mins", type=int)
    sp_st.add_argument("--dflash2", action="store_true")
    sp_st.add_argument("--wait", action="store_true")
    sp_st.add_argument("--wait-secs", type=float, default=30.0)
    sp_st.add_argument("--yes", action="store_true")
    sp_st.add_argument("--json", action="store_true")
    sp_st.set_defaults(func=cmd_start)

    sp_tn = sub.add_parser("tunnel", help="Open or restore loopback SSH tunnel")
    sp_tn.add_argument("--session")
    sp_tn.add_argument("--port", type=int)
    sp_tn.add_argument("--remote-port", type=int)
    sp_tn.set_defaults(func=cmd_tunnel)

    sp_sp = sub.add_parser("stop", help="Stop local tunnel/watchdog and optionally stop Colab VM")
    sp_sp.add_argument("--session")
    sp_sp.add_argument("--stop-vm", action="store_true")
    sp_sp.add_argument("--json", action="store_true")
    sp_sp.set_defaults(func=cmd_stop)

    sp_stat = sub.add_parser("status", help="Inspect Colab Maya session health & auth")
    sp_stat.add_argument("--session")
    sp_stat.add_argument("--json", action="store_true")
    sp_stat.set_defaults(func=cmd_status)

    sp_env = sub.add_parser("env", help="Print client shell exports (redacted unless --reveal)")
    sp_env.add_argument("--session")
    sp_env.add_argument("--client", choices=["claude", "codex", "openai"], default="claude")
    sp_env.add_argument("--reveal", action="store_true")
    sp_env.set_defaults(func=cmd_env)

    sp_lc = sub.add_parser("launch-client", help="Launch claude or codex wired to the active Colab Maya tunnel")
    sp_lc.add_argument("--client", choices=["claude", "codex"], required=True)
    sp_lc.add_argument("--session")
    sp_lc.add_argument("extra", nargs=argparse.REMAINDER)
    sp_lc.set_defaults(func=cmd_launch_client)

    sp_wd = sub.add_parser("watchdog", help="Idle auto-stop watchdog (internal)")
    sp_wd.add_argument("--session", required=True)
    sp_wd.add_argument("--idle-mins", type=int, default=30)
    sp_wd.add_argument("--once", action="store_true")
    sp_wd.set_defaults(func=cmd_watchdog)

    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return args.func(args)
    except (ColabError, subprocess.CalledProcessError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
