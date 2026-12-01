"""Colab G4 Project Maya adapter wrapper for herd-ctl."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from herd_lib.core import SYSTEM_ROOT, HerdError, run_cmd



def resolve_colab_maya_script() -> Path:
    """Locate colab_maya.py from HERD_COLAB_DIR, installed data dir, or repo tree."""
    env_dir = os.environ.get("HERD_COLAB_DIR")
    candidates = []
    if env_dir:
        candidates.append(Path(env_dir).expanduser() / "colab_maya.py")
    candidates.append(Path.home() / ".local" / "share" / "herd" / "colab-maya" / "colab_maya.py")
    candidates.append(SYSTEM_ROOT / "colab-maya" / "colab_maya.py")
    for cand in candidates:
        if cand.is_file():
            return cand
    raise HerdError(
        "Colab Maya adapter not found (~/.local/share/herd/colab-maya/colab_maya.py). "
        "Re-run system/install.sh to install it.",
        code=1,
    )


def run_colab_maya(argv: list[str], *, capture: bool = False) -> subprocess.CompletedProcess[str]:
    script = resolve_colab_maya_script()
    cmd = [sys.executable, str(script), *argv]
    if capture:
        return run_cmd(cmd, check=False, timeout=60)
    proc = subprocess.run(cmd, text=True)
    if proc.returncode != 0:
        raise HerdError(f"colab-maya {' '.join(argv)} failed (exit {proc.returncode})", code=proc.returncode)
    return subprocess.CompletedProcess(cmd, proc.returncode, "", "")


def colab_session_status(session: str = "herd-g4") -> dict[str, Any]:
    proc = run_colab_maya(["status", f"--session={session}", "--json"], capture=True)
    if proc.returncode != 0 or not proc.stdout.strip():
        raise HerdError(proc.stderr.strip() or f"Failed to query Colab session '{session}'", code=1)
    return json.loads(proc.stdout)


def cmd_colab(args: argparse.Namespace) -> int:
    action = args.colab_action
    argv: list[str] = [action]
    if action == "presets":
        if args.json:
            argv.append("--json")
    elif action == "status":
        argv.append(f"--session={args.session}")
        if args.json:
            argv.append("--json")
    elif action == "env":
        argv.extend([f"--session={args.session}", "--client", args.client])
        if args.reveal:
            argv.append("--reveal")
    elif action == "start":
        argv.extend(["--preset", args.preset, f"--session={args.session}"])
        if args.port is not None:
            argv.extend(["--port", str(args.port)])
        if args.remote_port is not None:
            argv.extend(["--remote-port", str(args.remote_port)])
        if args.parallel is not None:
            argv.extend(["--parallel", str(args.parallel)])
        if args.context is not None:
            argv.extend(["--context", str(args.context)])
        if args.idle_mins is not None:
            argv.extend(["--idle-mins", str(args.idle_mins)])
        if args.uncensored:
            argv.append("--uncensored")
        if args.dflash2:
            argv.append("--dflash2")
        if args.wait:
            argv.append("--wait")
        if args.yes:
            argv.append("--yes")
        if args.json:
            argv.append("--json")
    elif action == "stop":
        argv.append(f"--session={args.session}")
        if args.stop_vm:
            argv.append("--stop-vm")
        if args.json:
            argv.append("--json")
    elif action == "tunnel":
        argv.append(f"--session={args.session}")
        if args.port is not None:
            argv.extend(["--port", str(args.port)])
        if args.remote_port is not None:
            argv.extend(["--remote-port", str(args.remote_port)])
    else:
        raise HerdError(f"Unknown colab action: {action}", code=2)

    proc = run_colab_maya(argv, capture=False)
    return proc.returncode
