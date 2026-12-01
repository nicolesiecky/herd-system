"""Shared constants, errors, paths, and scheduler config persistence for herd-ctl."""

from __future__ import annotations

import contextlib
import datetime as dt
import fcntl
import json
import os
import subprocess
from pathlib import Path
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parent.parent
SKILL_DIR = SCRIPTS_DIR.parent
SYSTEM_ROOT = SKILL_DIR.parents[1]
SKILL_TEMPLATES_DIR = SKILL_DIR / "templates"

DEFAULT_SCHEDULER_CONFIG = Path.home() / ".config" / "herd" / "scheduler.json"
USAGE_STATE_DIR = Path.home() / ".local" / "state" / "omarchy" / "agents" / "usage"
HERDR_SETTINGS_FILE = Path.home() / ".config" / "herdr-app" / "settings.json"
OBSIDIAN_CONFIG_FILE = Path.home() / ".config" / "obsidian" / "obsidian.json"
CODEX_CONFIG_FILE = Path.home() / ".codex" / "config.toml"
GRAPHIFY_GLOBAL_PATH = (
    Path(os.environ["HERD_GLOBAL_GRAPH_PATH"]).expanduser()
    if os.environ.get("HERD_GLOBAL_GRAPH_PATH")
    else Path.home() / ".graphify" / "global-graph.json"
)
SYSTEMD_USER_DIR = Path.home() / ".config" / "systemd" / "user"

DEFAULT_POLICY: dict[str, Any] = {
    "agy_5h_soft_cap": 80,
    "agy_5h_hard_cap": 92,
    "agy_weekly_soft_cap": 85,
    "agy_weekly_hard_cap": 95,
    "codex_soft_cap": 80,
    "codex_hard_cap": 92,
    "target_hourly_burn_pct": 19,
    "default_slice_hours": 2,
    "rotation_mode": "round-robin",
    "reviewer_backend": "claude",
    "agy_unavailable_token_soft_cap": 40_000_000,
}

ROLE_META: dict[str, dict[str, str]] = {
    "orchestrator": {
        "panel": "1",
        "agent": "neon",
        "model": "Orchestrator (Neon)",
        "label": "Neon (Plan + Hydrogen)",
        "badge": "1 · ORCHESTRATOR",
    },
    "architect": {
        "panel": "2",
        "agent": "carbon",
        "model": "Gemini 4 Carbon (High)",
        "label": "Carbon",
        "badge": "2 · ARCHITECT",
    },
    "executor": {
        "panel": "3",
        "agent": "hydrogen",
        "model": "Gemini 4 Hydrogen",
        "label": "Hydrogen",
        "badge": "3 · EXECUTOR",
    },
    "reviewer": {
        "panel": "4",
        "agent": "claude-reviewer",
        "model": "Claude Sonnet 5.5 (High)",
        "label": "Claude Reviewer",
        "badge": "4 · REVIEWER",
    },
}

ROLE_ALIASES: dict[str, str] = {
    "orchestrator": "orchestrator",
    "neon": "orchestrator",
    "panel1": "orchestrator",
    "1": "orchestrator",
    "architect": "architect",
    "carbon": "architect",
    "panel2": "architect",
    "2": "architect",
    "executor": "executor",
    "hydrogen": "executor",
    "panel3": "executor",
    "3": "executor",
    "reviewer": "reviewer",
    "claude": "reviewer",
    "sonnet": "reviewer",
    "opus": "reviewer",
    "codex": "reviewer",
    "terra": "reviewer",
    "panel4": "reviewer",
    "4": "reviewer",
}

LOCKS_HEADER = """# Active File & Scope Locks (`.herd/LOCKS.md`)

> Managed atomically by `herd-ctl lock`. Do NOT edit concurrently without locking.
> Rule: Panel 3 (`executor`) MUST NOT touch any path, directory, or glob overlapping an active `neon-internal` or `architect` lock.

| Owner | Task ID | Paths | Acquired At | Note |
|---|---|---|---|---|
"""

HERD_GITIGNORE = """.locks.flock
*.tmp
"""



class HerdError(RuntimeError):
    """Domain error carrying an explicit CLI exit code."""

    def __init__(self, message: str, code: int = 1) -> None:
        super().__init__(message)
        self.code = code


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %Z")


def now_utc_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso_dt(raw: str | None) -> dt.datetime | None:
    if not raw:
        return None
    try:
        norm = raw.strip().replace("Z", "+00:00")
        parsed = dt.datetime.fromisoformat(norm)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.astimezone(dt.timezone.utc)
    except ValueError:
        return None


def is_home_dir(path: Path) -> bool:
    return path.resolve() == Path.home().resolve()


def run_cmd(
    args: list[str],
    *,
    cwd: Path | None = None,
    check: bool = True,
    timeout: int | None = 30,
) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        args,
        cwd=str(cwd) if cwd else None,
        text=True,
        capture_output=True,
        timeout=timeout,
    )
    if check and proc.returncode != 0:
        detail = proc.stderr.strip() or proc.stdout.strip() or f"exit {proc.returncode}"
        raise HerdError(f"Command failed ({' '.join(args)}): {detail}", code=proc.returncode or 1)
    return proc


def normalize_role(role_arg: str) -> str:
    key = role_arg.strip().lower()
    if key not in ROLE_ALIASES:
        valid = ", ".join(sorted(ROLE_META.keys()))
        raise HerdError(
            f"Unknown role '{role_arg}'. Valid roles: {valid} (aliases: neon, carbon, hydrogen, claude, sonnet, opus, codex, terra).",
            code=2,
        )
    return ROLE_ALIASES[key]


def find_herd_root(cwd: Path) -> Path:
    return cwd.resolve() / ".herd"


def scheduler_flock_path(cfg_path: Path) -> Path:
    return cfg_path.parent / f".{cfg_path.name}.flock"


@contextlib.contextmanager
def scheduler_lock(cfg_path: Path):
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    fl = scheduler_flock_path(cfg_path)
    with fl.open("w", encoding="utf-8") as fh:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def load_scheduler_config(cfg_path: Path) -> dict[str, Any]:
    if not cfg_path.exists():
        return {
            "policy": dict(DEFAULT_POLICY),
            "cursor": 0,
            "projects": [],
            "tasks": [],
            "history": [],
        }
    data = json.loads(cfg_path.read_text(encoding="utf-8"))
    policy = dict(DEFAULT_POLICY)
    policy.update(data.get("policy") or {})
    data["policy"] = policy
    data.setdefault("cursor", 0)
    data.setdefault("projects", [])
    data.setdefault("tasks", [])
    data.setdefault("history", [])
    return data


def save_scheduler_config(cfg_path: Path, data: dict[str, Any]) -> None:
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = cfg_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    tmp.replace(cfg_path)
