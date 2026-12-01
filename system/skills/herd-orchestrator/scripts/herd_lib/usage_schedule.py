"""Live usage monitoring, fallback readiness discovery, and round-robin scheduler."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import shutil
import sys
from pathlib import Path
from typing import Any

from herd_lib.colab import colab_session_status
from herd_lib.core import (
    DEFAULT_POLICY,
    SYSTEMD_USER_DIR,
    USAGE_STATE_DIR,
    HerdError,
    load_scheduler_config,
    normalize_role,
    now_utc_iso,
    parse_iso_dt,
    run_cmd,
    save_scheduler_config,
    scheduler_lock,
)
from herd_lib.dispatch import (
    dispatch_architect_impl,
    dispatch_executor_impl,
    dispatch_review_impl,
)
from herd_lib.herdr import (
    caller_identity,
    get_live_terminals,
    herdr_app_ls_safe,
    resolve_role_terminal,
    send_to_terminal,
)



def read_usage_record(agent_id: str) -> dict[str, Any] | None:
    path = USAGE_STATE_DIR / f"{agent_id}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _safe_top_models(raw_map: Any, limit: int = 4) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Normalize optional per-model token telemetry without failing on malformed values."""
    if not isinstance(raw_map, dict):
        return {}, []
    parsed: list[dict[str, Any]] = []
    for model_name, raw_val in raw_map.items():
        if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float, str)):
            continue
        try:
            num = float(raw_val)
        except (ValueError, TypeError):
            continue
        if not math.isfinite(num) or num <= 0:
            continue
        parsed.append({"model": str(model_name), "tokens": int(num)})
    parsed.sort(key=lambda item: item["tokens"], reverse=True)
    return raw_map, parsed[:limit]


def _collect_colab_fallback_hint() -> dict[str, Any] | None:
    """Inspect local Colab Maya / colab-cli state without claiming stale files are live."""
    home = Path.home()
    env_state_dir = os.environ.get("HERD_COLAB_STATE_DIR")
    colab_state_dir = (
        Path(env_state_dir).expanduser() if env_state_dir else home / ".config" / "herd" / "colab-maya"
    )
    configured_sessions: list[str] = []
    live_sessions: list[str] = []
    seen_sessions: set[str] = set()
    if colab_state_dir.is_dir():
        for p in sorted(colab_state_dir.glob("*.json")):
            if not p.is_file() or p.name.endswith(".tmp"):
                continue
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(data, dict) or not isinstance(data.get("session"), str) or not data.get("preset"):
                continue
            sess_name = data["session"]
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,47}", sess_name):
                continue
            if sess_name in seen_sessions:
                continue
            seen_sessions.add(sess_name)
            configured_sessions.append(sess_name)
            try:
                st = colab_session_status(sess_name)
                if st.get("configured") and st.get("server_ready") and st.get("auth_enforced"):
                    live_sessions.append(sess_name)
            except Exception:
                pass

    env_colab_bin = os.environ.get("HERD_COLAB_BIN")
    local_colab_bin = home / ".local" / "bin" / "colab"
    has_colab_bin = bool(
        (env_colab_bin and (shutil.which(env_colab_bin) or Path(env_colab_bin).expanduser().is_file()))
        or shutil.which("colab")
        or local_colab_bin.is_file()
    )
    cli_configured = False
    sessions_file = home / ".config" / "colab-cli" / "sessions.json"
    if has_colab_bin and sessions_file.is_file():
        try:
            sess_data = json.loads(sessions_file.read_text(encoding="utf-8"))
            cli_configured = isinstance(sess_data, (dict, list)) and bool(sess_data)
        except Exception:
            cli_configured = False

    if not (live_sessions or configured_sessions or cli_configured):
        return None
    return {
        "backend": "colab",
        "live_sessions": live_sessions,
        "configured_sessions": configured_sessions,
        "cli_configured": cli_configured,
    }


def parse_limit_entry(lim: dict[str, Any], window_hours: float | None = None) -> dict[str, Any]:
    raw_pct = float(lim.get("percent") or 0.0)
    used_pct = round(max(0.0, min(100.0, raw_pct * 100.0)), 2)
    remaining_pct = round(max(0.0, 100.0 - used_pct), 2)
    resets_at = str(lim.get("resetsAt") or "").strip()
    reset_dt = parse_iso_dt(resets_at)
    now = dt.datetime.now(dt.timezone.utc)
    mins_left: int | None = None
    elapsed_frac: float | None = None
    if reset_dt is not None:
        secs_left = max(0.0, (reset_dt - now).total_seconds())
        mins_left = int(round(secs_left / 60.0))
        if window_hours:
            win_secs = window_hours * 3600.0
            elapsed_frac = max(0.0, min(1.0, 1.0 - (secs_left / win_secs)))
    unavailable = (not resets_at) and (elapsed_frac is None) and used_pct == 0.0
    return {
        "label": lim.get("label") or lim.get("title") or "",
        "telemetry_status": "unavailable" if unavailable else "live",
        "used_pct": None if unavailable else used_pct,
        "remaining_pct": None if unavailable else remaining_pct,
        "resets_at": resets_at,
        "minutes_to_reset": mins_left,
        "elapsed_fraction": round(elapsed_frac, 3) if elapsed_frac is not None else None,
    }


def _match_agy_limit(limits: list[dict[str, Any]], *, exact_labels: set[str], exact_titles: set[str], fallback_re: str) -> dict[str, Any] | None:
    for l in limits:
        lbl = str(l.get("label") or "").strip().lower()
        ttl = str(l.get("title") or "").strip().lower()
        if lbl in exact_labels or ttl in exact_titles:
            return l
    return next(
        (
            l
            for l in limits
            if re.search(fallback_re, f"{l.get('label') or ''} {l.get('title') or ''}", re.I)
        ),
        None,
    )


def collect_usage_snapshot(*, refresh: bool = False, policy: dict[str, Any] | None = None) -> dict[str, Any]:
    pol = dict(DEFAULT_POLICY)
    if policy:
        pol.update(policy)

    refresh_warning: str | None = None
    if refresh:
        updater = shutil.which("omarchy-agent-usage-update") or "/usr/share/omarchy/bin/omarchy-agent-usage-update"
        if Path(updater).exists():
            proc = run_cmd([updater, "--limits-only", "agy", "codex"], check=False, timeout=25)
            if proc.returncode != 0:
                refresh_warning = proc.stderr.strip() or f"usage refresh exited {proc.returncode}"

    agy_raw = read_usage_record("agy") or {}
    codex_raw = read_usage_record("codex") or {}

    agy_limits = agy_raw.get("limits") or []
    agy_5h_raw = _match_agy_limit(
        agy_limits,
        exact_labels={"session (5-hour)", "5-hour", "5h session"},
        exact_titles={"session"},
        fallback_re=r"\b5h\b|5-hour|session",
    )
    agy_wk_raw = _match_agy_limit(
        agy_limits,
        exact_labels={"weekly (7-day)", "7-day", "weekly"},
        exact_titles={"weekly"},
        fallback_re=r"\b7d\b|7-day|weekly",
    )

    agy_5h = parse_limit_entry(agy_5h_raw, window_hours=5.0) if agy_5h_raw else None
    agy_wk = parse_limit_entry(agy_wk_raw, window_hours=168.0) if agy_wk_raw else None

    codex_limits = codex_raw.get("limits") or []
    codex_primary = parse_limit_entry(codex_limits[0]) if codex_limits else None

    agy_5h_used = agy_5h["used_pct"] if (agy_5h and agy_5h["used_pct"] is not None) else 0.0
    agy_wk_used = agy_wk["used_pct"] if (agy_wk and agy_wk["used_pct"] is not None) else 0.0
    codex_used = codex_primary["used_pct"] if (codex_primary and codex_primary["used_pct"] is not None) else 0.0

    agy_unavailable = (not agy_5h) or (agy_5h.get("telemetry_status") == "unavailable")
    agy_status = "unavailable" if agy_unavailable else "live"

    # Linear 5h burn check: flag PACE if burning > 20 percentage points faster than linear clock.
    expected_linear_pct: float | None = None
    burn_delta_pct: float | None = None
    if agy_5h and not agy_unavailable and agy_5h["elapsed_fraction"] is not None:
        expected_linear_pct = round(agy_5h["elapsed_fraction"] * 100.0, 2)
        burn_delta_pct = round(agy_5h_used - expected_linear_pct, 2)

    reviewer_backend = str(pol.get("reviewer_backend") or "claude").strip().lower()
    codex_active = reviewer_backend == "codex"
    reasons: list[str] = []
    notes: list[str] = []
    pacing = "GREEN"
    if (
        agy_5h_used >= pol["agy_5h_hard_cap"]
        or agy_wk_used >= pol["agy_weekly_hard_cap"]
        or (codex_active and codex_used >= pol["codex_hard_cap"])
    ):
        pacing = "HOLD_UNTIL_RESET"
        if agy_5h_used >= pol["agy_5h_hard_cap"]:
            reasons.append(f"AGY 5h ({agy_5h_used}%) >= hard cap ({pol['agy_5h_hard_cap']}%)")
        if agy_wk_used >= pol["agy_weekly_hard_cap"]:
            reasons.append(f"AGY weekly ({agy_wk_used}%) >= hard cap ({pol['agy_weekly_hard_cap']}%)")
        if codex_active and codex_used >= pol["codex_hard_cap"]:
            reasons.append(f"Codex ({codex_used}%) >= hard cap ({pol['codex_hard_cap']}%)")
    elif (
        agy_5h_used >= pol["agy_5h_soft_cap"]
        or agy_wk_used >= pol["agy_weekly_soft_cap"]
        or (codex_active and codex_used >= pol["codex_soft_cap"])
        or (
            agy_5h
            and not agy_unavailable
            and (agy_5h["elapsed_fraction"] or 0.0) >= 0.05
            and (burn_delta_pct or 0.0) > 20.0
        )
    ):
        pacing = "PACE"
        if agy_5h_used >= pol["agy_5h_soft_cap"]:
            reasons.append(f"AGY 5h ({agy_5h_used}%) >= soft cap ({pol['agy_5h_soft_cap']}%)")
        if agy_wk_used >= pol["agy_weekly_soft_cap"]:
            reasons.append(f"AGY weekly ({agy_wk_used}%) >= soft cap ({pol['agy_weekly_soft_cap']}%)")
        if codex_active and codex_used >= pol["codex_soft_cap"]:
            reasons.append(f"Codex ({codex_used}%) >= soft cap ({pol['codex_soft_cap']}%)")
        if burn_delta_pct is not None and burn_delta_pct > 20.0 and (agy_5h and (agy_5h["elapsed_fraction"] or 0.0) >= 0.05):
            reasons.append(f"AGY 5h burn {burn_delta_pct:+.1f}% ahead of linear 5h pace ({expected_linear_pct}%)")

    if agy_unavailable:
        today_tokens = int(agy_raw.get("todayTotalTokens") or 0)
        tok_cap = int(pol.get("agy_unavailable_token_soft_cap") or 40_000_000)
        detail = "5h limit not reported" if not agy_5h else "empty resetsAt"
        notes.append(
            f"AGY quota telemetry unavailable ({detail}; linear burn inactive; {today_tokens:,} local tokens today)"
        )
        if today_tokens >= tok_cap and pacing == "GREEN":
            pacing = "PACE"
            reasons.append(
                f"AGY telemetry unavailable and local spend ({today_tokens:,} tokens) >= fallback soft cap ({tok_cap:,})"
            )
        elif pacing == "GREEN" and reviewer_backend != "codex":
            pacing = "TELEMETRY_UNAVAILABLE"

    if not codex_active and codex_used >= pol["codex_soft_cap"]:
        notes.append(f"Codex at {codex_used}% (inactive; reviewer_backend={reviewer_backend})")

    available_review_fallbacks: list[dict[str, Any]] = []
    if codex_primary and codex_primary.get("used_pct") is not None and codex_used < pol["codex_soft_cap"] and reviewer_backend != "codex":
        available_review_fallbacks.append(
            {
                "backend": "codex",
                "used_pct": codex_used,
                "remaining_pct": codex_primary["remaining_pct"],
                "minutes_to_reset": codex_primary["minutes_to_reset"],
            }
        )
    colab_hint = _collect_colab_fallback_hint()
    if colab_hint:
        available_review_fallbacks.append(colab_hint)

    today_models_map, top_models_today = _safe_top_models(agy_raw.get("todayTokensByModel"))

    return {
        "checked_at": now_utc_iso(),
        "refresh_warning": refresh_warning,
        "pacing": pacing,
        "reasons": reasons,
        "notes": notes,
        "available_review_fallbacks": available_review_fallbacks,
        "policy": pol,
        "agy": {
            "tier": agy_raw.get("tierLabel") or "-",
            "telemetry_status": agy_status,
            "updated_at": agy_raw.get("updatedAt"),
            "session_5h": agy_5h,
            "weekly_7d": agy_wk,
            "expected_linear_5h_pct": expected_linear_pct,
            "burn_delta_5h_pct": burn_delta_pct,
            "today_prompts": agy_raw.get("todayPrompts", 0),
            "today_tokens": agy_raw.get("todayTotalTokens", 0),
            "today_tokens_by_model": today_models_map,
            "top_models_today": top_models_today,
        },
        "codex": {
            "tier": codex_raw.get("tierLabel") or "-",
            "updated_at": codex_raw.get("updatedAt"),
            "primary_window": codex_primary,
            "today_prompts": codex_raw.get("todayPrompts", 0),
            "today_tokens": codex_raw.get("todayTotalTokens", 0),
        },
    }


def fmt_mins(mins: int | None) -> str:
    if mins is None:
        return "-"
    h, m = divmod(mins, 60)
    return f"{h}h{m:02d}m" if h else f"{m}m"


def cmd_usage(args: argparse.Namespace) -> int:
    cfg = load_scheduler_config(Path(args.config))
    snap = collect_usage_snapshot(refresh=args.refresh, policy=cfg["policy"])
    if args.json:
        print(json.dumps(snap, indent=2))
        return 0

    if snap["refresh_warning"]:
        print(f"Warning: {snap['refresh_warning']}", file=sys.stderr)

    agy = snap["agy"]
    cdx = snap["codex"]
    s5 = agy["session_5h"]
    wk = agy["weekly_7d"]
    cp = cdx["primary_window"]

    print(f"Herd Usage & Pacing | Verdict: {snap['pacing']} | Reviewer Backend: {snap['policy'].get('reviewer_backend', 'claude')}")
    if snap["reasons"]:
        print(f"  Reasons: {'; '.join(snap['reasons'])}")
    if snap.get("notes"):
        print(f"  Notes: {'; '.join(snap['notes'])}")
    print("-" * 80)
    if s5 and s5["used_pct"] is not None:
        print(
            f"  AGY ({agy['tier']}) 5h Session : {s5['used_pct']:>5.1f}% used ({s5['remaining_pct']:.1f}% left) | resets in {fmt_mins(s5['minutes_to_reset'])}"
            + (f" | linear expected {agy['expected_linear_5h_pct']:.1f}%" if agy["expected_linear_5h_pct"] is not None else "")
        )
    elif s5:
        print(f"  AGY ({agy['tier']}) 5h Session : n/a ({s5.get('telemetry_status', 'unavailable')})")
    else:
        print(f"  AGY ({agy['tier']}) 5h Session : n/a (not reported by CLI)")
    if wk and wk["used_pct"] is not None:
        print(f"  AGY ({agy['tier']}) 7d Weekly  : {wk['used_pct']:>5.1f}% used ({wk['remaining_pct']:.1f}% left) | resets in {fmt_mins(wk['minutes_to_reset'])}")
    elif wk:
        print(f"  AGY ({agy['tier']}) 7d Weekly  : n/a (telemetry unavailable - empty resetsAt)")
    print(f"  AGY Today               : {agy['today_prompts']} prompts | {agy['today_tokens']:,} tokens")
    if agy.get("top_models_today"):
        top_str = " · ".join(f"{m['model']} ({m['tokens']:,})" for m in agy["top_models_today"][:3])
        print(f"  AGY Top Models Today    : {top_str}")
    if cp and cp["used_pct"] is not None:
        print(f"  Codex ({cdx['tier']}) {cp['label']:<11}: {cp['used_pct']:>5.1f}% used ({cp['remaining_pct']:.1f}% left) | resets in {fmt_mins(cp['minutes_to_reset'])}")
    else:
        print(f"  Codex ({cdx['tier']})            : n/a (unavailable)")
    print(f"  Codex Today             : {cdx['today_prompts']} prompts | {cdx['today_tokens']:,} tokens")
    if snap.get("available_review_fallbacks"):
        fb_parts: list[str] = []
        for fb in snap["available_review_fallbacks"]:
            if fb["backend"] == "codex":
                fb_parts.append(f"--backend codex ({fb['remaining_pct']:.1f}% left)")
            elif fb["backend"] == "colab":
                if fb.get("live_sessions"):
                    fb_parts.append(f"--backend colab (live: {', '.join(fb['live_sessions'])})")
                else:
                    fb_parts.append("--backend colab (inactive; start explicitly via `herd-ctl colab start`)")
        if fb_parts:
            print(f"  Review Fallbacks        : {' | '.join(fb_parts)}")
    print("-" * 80)
    return 0


def next_queue_task_id(tasks: list[dict[str, Any]]) -> str:
    max_num = 0
    for t in tasks:
        m = re.match(r"^Q-(\d+)$", str(t.get("id") or ""))
        if m:
            max_num = max(max_num, int(m.group(1)))
    return f"Q-{max_num + 1:03d}"


def cmd_queue(args: argparse.Namespace) -> int:
    cfg_path = Path(args.config)

    if args.queue_action == "project-ls":
        data = load_scheduler_config(cfg_path)
        if args.json:
            print(json.dumps(data["projects"], indent=2))
            return 0
        if not data["projects"]:
            print("No projects registered. Add one with: herd-ctl queue project-add <name> <path>")
            return 0
        print(f"{'NAME':<18} {'ENABLED':<8} {'SLICE(h)':<9} {'BUDGET%':<8} {'SPACE':<18} {'PATH'}")
        print("-" * 88)
        for p in data["projects"]:
            print(
                f"{p['name']:<18} {str(p.get('enabled', True)):<8} {p.get('slice_hours', 2):<9} "
                f"{p.get('budget_pct', 25):<8} {(p.get('space') or '-'):<18} {p['path']}"
            )
        return 0

    if args.queue_action == "project-add":
        proj_path = str(Path(args.path).resolve())
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            existing = next((p for p in data["projects"] if p["name"] == args.name), None)
            entry = {
                "name": args.name,
                "path": proj_path,
                "slice_hours": args.slice_hours,
                "budget_pct": args.budget_pct,
                "space": args.space or args.name,
                "enabled": True,
                "last_dispatched_at": existing.get("last_dispatched_at") if existing else None,
            }
            if existing:
                data["projects"] = [entry if p["name"] == args.name else p for p in data["projects"]]
            else:
                data["projects"].append(entry)
            save_scheduler_config(cfg_path, data)
        print(f"Registered project '{args.name}' -> {proj_path} (slice={args.slice_hours}h, space={entry['space']})")
        return 0

    if args.queue_action == "project-rm":
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            before = len(data["projects"])
            data["projects"] = [p for p in data["projects"] if p["name"] != args.name]
            if len(data["projects"]) == before:
                raise HerdError(f"Project '{args.name}' not found.", code=3)
            if data["projects"]:
                data["cursor"] = data["cursor"] % len(data["projects"])
            else:
                data["cursor"] = 0
            save_scheduler_config(cfg_path, data)
        print(f"Removed project '{args.name}'.")
        return 0

    if args.queue_action == "project-toggle":
        enable = True if args.enable else False
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            proj = next((p for p in data["projects"] if p["name"] == args.name), None)
            if not proj:
                raise HerdError(f"Project '{args.name}' not found.", code=3)
            proj["enabled"] = enable
            save_scheduler_config(cfg_path, data)
        print(f"Project '{args.name}' enabled={enable}.")
        return 0

    if args.queue_action == "add":
        role = normalize_role(args.role)
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            if not any(p["name"] == args.project for p in data["projects"]):
                raise HerdError(f"Unknown project '{args.project}'. Register it first with 'herd-ctl queue project-add'.", code=3)
            tid = next_queue_task_id(data["tasks"])
            task = {
                "id": tid,
                "project": args.project,
                "role": role,
                "title": args.title,
                "prompt": args.prompt,
                "files": [f.strip() for f in args.files.split(",") if f.strip()] if args.files else [],
                "priority": args.priority,
                "ultra": bool(args.ultra),
                "status": "pending",
                "created_at": now_utc_iso(),
                "dispatched_at": None,
                "completed_at": None,
                "target_terminal": None,
            }
            data["tasks"].append(task)
            save_scheduler_config(cfg_path, data)
        print(f"Queued {tid}: [{args.project}] role={role} priority={args.priority} — {args.title}")
        return 0

    if args.queue_action == "ls":
        data = load_scheduler_config(cfg_path)
        tasks = data["tasks"]
        if args.project:
            tasks = [t for t in tasks if t["project"] == args.project]
        if not args.all:
            tasks = [t for t in tasks if t["status"] in ("pending", "dispatched")]
        if args.json:
            print(json.dumps(tasks, indent=2))
            return 0
        if not tasks:
            print("Queue is empty.")
            return 0
        print(f"{'ID':<7} {'STATUS':<11} {'PRI':<4} {'PROJECT':<16} {'ROLE':<13} {'TITLE'}")
        print("-" * 88)
        for t in tasks:
            print(f"{t['id']:<7} {t['status']:<11} {t['priority']:<4} {t['project']:<16} {t['role']:<13} {t['title']}")
        return 0

    if args.queue_action == "done":
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            task = next((t for t in data["tasks"] if t["id"] == args.task_id), None)
            if not task:
                raise HerdError(f"Task '{args.task_id}' not found.", code=3)
            task["status"] = "done"
            task["completed_at"] = now_utc_iso()
            save_scheduler_config(cfg_path, data)
        print(f"Marked {args.task_id} as done.")
        return 0

    if args.queue_action == "rm":
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            before = len(data["tasks"])
            data["tasks"] = [t for t in data["tasks"] if t["id"] != args.task_id]
            if len(data["tasks"]) == before:
                raise HerdError(f"Task '{args.task_id}' not found.", code=3)
            save_scheduler_config(cfg_path, data)
        print(f"Removed task {args.task_id}.")
        return 0

    raise HerdError(f"Unknown queue action: {args.queue_action}", code=2)


def select_next_dispatch(
    data: dict[str, Any],
    snap: dict[str, Any],
    live_terms: list[dict[str, Any]],
    app_state: dict[str, Any] | None,
) -> tuple[int, dict[str, Any], dict[str, Any], dict[str, Any]] | tuple[None, None, None, None]:
    """Select (project_index, project, task, target_terminal) honoring pacing & idle panels."""
    projects = data["projects"]
    if not projects:
        return None, None, None, None

    pol = snap["policy"]
    raw_agy_5h = (snap["agy"].get("session_5h") or {}).get("used_pct")
    raw_codex = (snap["codex"].get("primary_window") or {}).get("used_pct")
    agy_unknown = (raw_agy_5h is None) or (snap["agy"].get("telemetry_status") == "unavailable")
    codex_unknown = raw_codex is None
    # Guard against None when telemetry is unavailable; use unavailable token soft-cap conservatively.
    agy_5h_used = 0.0 if raw_agy_5h is None else float(raw_agy_5h)
    codex_used = 0.0 if raw_codex is None else float(raw_codex)
    agy_soft = (
        snap["agy"].get("today_tokens", 0) >= pol.get("agy_unavailable_token_soft_cap", 40_000_000)
        if agy_unknown
        else (agy_5h_used >= pol["agy_5h_soft_cap"])
    )
    codex_soft = False if codex_unknown else (codex_used >= pol["codex_soft_cap"])

    n = len(projects)
    start = int(data.get("cursor") or 0) % n
    ordered_indices = [(start + i) % n for i in range(n)]

    for idx in ordered_indices:
        proj = projects[idx]
        if not proj.get("enabled", True):
            continue
        pending = [t for t in data["tasks"] if t["project"] == proj["name"] and t["status"] == "pending"]
        if not pending:
            continue
        pending.sort(key=lambda t: (int(t.get("priority", 2)), str(t.get("created_at") or "")))

        # In PACE mode, filter roles toward whichever provider still has headroom when possible.
        reviewer_backend = str(pol.get("reviewer_backend") or "claude").strip().lower()
        if snap["pacing"] == "PACE" and reviewer_backend == "codex":
            if agy_soft and not codex_soft:
                rev_only = [t for t in pending if t["role"] == "reviewer"]
                if rev_only:
                    pending = rev_only
            elif codex_soft and not agy_soft:
                non_rev = [t for t in pending if t["role"] != "reviewer"]
                if non_rev:
                    pending = non_rev

        for task in pending:
            try:
                term = resolve_role_terminal(
                    task["role"],
                    live_terms,
                    space_hint=proj.get("space"),
                    cwd_hint=Path(proj["path"]),
                    app_state=app_state,
                )
            except HerdError:
                continue
            st = (term.get("status") or {}).get("state")
            if st in ("working", "blocked"):
                continue
            return idx, proj, task, term

    return None, None, None, None


def execute_queued_task(proj: dict[str, Any], task: dict[str, Any], term: dict[str, Any]) -> None:
    proj_cwd = Path(proj["path"]).resolve()
    role = task["role"]
    cid, crole = caller_identity()

    if role == "architect":
        dispatch_architect_impl(
            kind="arch",
            target=f"{task['title']}\n\n{task['prompt']}",
            cwd=proj_cwd,
            space_hint=proj.get("space"),
            wait=False,
            timeout=None,
        )
    elif role == "executor":
        if task.get("files"):
            dispatch_executor_impl(
                task_id=task["id"],
                files_csv=",".join(task["files"]),
                task_text=task["prompt"],
                cwd=proj_cwd,
                space_hint=proj.get("space"),
                wait=False,
                timeout=None,
            )
        else:
            send_to_terminal(
                term["address"],
                "executor",
                f"Queued task `{task['id']}` ({task['title']}) in `{proj_cwd}`.\nActivate `herd-executor`.\n{task['prompt']}",
                caller_id=cid,
                caller_role=crole,
            )
    elif role == "reviewer":
        dispatch_review_impl(
            cwd=proj_cwd,
            ultra=bool(task.get("ultra")),
            base=None,
            scope=f"[{task['id']}] {task['title']}\n{task['prompt']}",
            spec=None,
            space_hint=proj.get("space"),
            wait=False,
            timeout=None,
        )
    else:
        send_to_terminal(
            term["address"],
            "orchestrator",
            f"Queued orchestrator task `{task['id']}` ({task['title']}) in `{proj_cwd}`.\nActivate `herd-orchestrator`.\n{task['prompt']}",
            caller_id=cid,
            caller_role=crole,
        )


def cmd_schedule(args: argparse.Namespace) -> int:
    cfg_path = Path(args.config)

    if args.sched_action == "daemon-install":
        herd_ctl_bin = shutil.which("herd-ctl") or str(Path.home() / ".local" / "bin" / "herd-ctl")
        SYSTEMD_USER_DIR.mkdir(parents=True, exist_ok=True)
        svc = SYSTEMD_USER_DIR / "herd-scheduler.service"
        tmr = SYSTEMD_USER_DIR / "herd-scheduler.timer"
        svc.write_text(
            f"[Unit]\n"
            f"Description=Herd Usage-Paced Multi-Project Scheduler Tick\n\n"
            f"[Service]\n"
            f"Type=oneshot\n"
            f"ExecStart={herd_ctl_bin} schedule tick --refresh\n",
            encoding="utf-8",
        )
        tmr.write_text(
            f"[Unit]\n"
            f"Description=Run Herd Scheduler every {args.interval_min} minutes\n\n"
            f"[Timer]\n"
            f"OnBootSec=5min\n"
            f"OnUnitActiveSec={args.interval_min}min\n"
            f"Persistent=true\n\n"
            f"[Install]\n"
            f"WantedBy=timers.target\n",
            encoding="utf-8",
        )
        run_cmd(["systemctl", "--user", "daemon-reload"], check=False)
        if args.start:
            run_cmd(["systemctl", "--user", "enable", "--now", "herd-scheduler.timer"])
            print(f"Installed and started {tmr} (every {args.interval_min}m).")
        else:
            print(f"Installed {svc} and {tmr} (every {args.interval_min}m).")
            print("Enable with: systemctl --user enable --now herd-scheduler.timer")
        return 0

    if args.sched_action == "daemon-remove":
        run_cmd(["systemctl", "--user", "disable", "--now", "herd-scheduler.timer"], check=False)
        for fname in ("herd-scheduler.timer", "herd-scheduler.service"):
            p = SYSTEMD_USER_DIR / fname
            if p.exists():
                p.unlink()
        run_cmd(["systemctl", "--user", "daemon-reload"], check=False)
        print("Removed herd-scheduler systemd user timer and service.")
        return 0

    if args.sched_action == "status":
        data = load_scheduler_config(cfg_path)
        snap = collect_usage_snapshot(refresh=args.refresh, policy=data["policy"])
        pending_count = sum(1 for t in data["tasks"] if t["status"] == "pending")
        next_candidate = None
        if snap["pacing"] != "HOLD_UNTIL_RESET" and data["projects"] and pending_count > 0:
            live_terms = get_live_terminals()
            app_state = herdr_app_ls_safe()
            idx, proj, task, term = select_next_dispatch(data, snap, live_terms, app_state)
            if task and proj and term:
                next_candidate = {"project": proj["name"], "task_id": task["id"], "role": task["role"], "terminal": term["address"], "title": task["title"]}

        payload = {
            "usage": snap,
            "cursor": data["cursor"],
            "projects": len(data["projects"]),
            "pending_tasks": pending_count,
            "next_dispatch": next_candidate,
            "recent_history": data["history"][-5:],
        }
        if args.json:
            print(json.dumps(payload, indent=2))
            return 0
        print(f"Schedule Status | Pacing: {snap['pacing']} | Backend: {snap['policy'].get('reviewer_backend', 'claude')} | Projects: {len(data['projects'])} | Pending Tasks: {pending_count} | Cursor: {data['cursor']}")
        if snap["reasons"]:
            print(f"  Pacing notes: {'; '.join(snap['reasons'])}")
        if snap.get("notes"):
            print(f"  Info: {'; '.join(snap['notes'])}")
        if next_candidate:
            print(
                f"  Next eligible: [{next_candidate['project']}] {next_candidate['task_id']} -> "
                f"{next_candidate['role']} ({next_candidate['terminal']}): {next_candidate['title']}"
            )
        else:
            print("  Next eligible: none ready (empty queue, busy panels, or HOLD_UNTIL_RESET)")
        return 0

    if args.sched_action == "tick":
        with scheduler_lock(cfg_path):
            data = load_scheduler_config(cfg_path)
            snap = collect_usage_snapshot(refresh=args.refresh, policy=data["policy"])
            if snap["pacing"] == "HOLD_UNTIL_RESET":
                print(f"HOLD_UNTIL_RESET: skipping dispatch ({'; '.join(snap['reasons'])})")
                return 0
            if snap["pacing"] == "TELEMETRY_UNAVAILABLE":
                print("Warning: AGY quota telemetry unavailable (fail-open; monitoring local tokens).", file=sys.stderr)
            if not data["projects"]:
                print("No projects in scheduler queue.")
                return 0
            live_terms = get_live_terminals()
            app_state = herdr_app_ls_safe()
            idx, proj, task, term = select_next_dispatch(data, snap, live_terms, app_state)
            if idx is None or proj is None or task is None or term is None:
                print(f"No idle panel with eligible pending tasks (pacing={snap['pacing']}).")
                return 0

            if args.dry_run:
                print(
                    f"DRY-RUN WOULD DISPATCH [{proj['name']}] {task['id']} -> {task['role']} ({term['address']}) | "
                    f"pacing={snap['pacing']} | title={task['title']}"
                )
                return 0

            execute_queued_task(proj, task, term)
            ts = now_utc_iso()
            task["status"] = "dispatched"
            task["dispatched_at"] = ts
            task["target_terminal"] = term["address"]
            proj["last_dispatched_at"] = ts
            data["cursor"] = (idx + 1) % len(data["projects"])
            data["history"].append(
                {
                    "at": ts,
                    "project": proj["name"],
                    "task_id": task["id"],
                    "role": task["role"],
                    "terminal": term["address"],
                    "pacing": snap["pacing"],
                }
            )
            data["history"] = data["history"][-200:]
            save_scheduler_config(cfg_path, data)
            print(f"Dispatched [{proj['name']}] {task['id']} -> {task['role']} ({term['address']}) | next cursor={data['cursor']}")
            return 0

    raise HerdError(f"Unknown schedule action: {args.sched_action}", code=2)
