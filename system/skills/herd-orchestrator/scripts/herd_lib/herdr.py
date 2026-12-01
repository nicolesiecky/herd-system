"""Herdr terminal discovery, role resolution, auto-labeling, and handoff messaging."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from herd_lib.core import ROLE_META, HerdError, normalize_role, run_cmd



def hc_json(args: list[str]) -> Any:
    proc = run_cmd(["hc", *args, "--json"])
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise HerdError(f"Invalid JSON from hc {' '.join(args)}: {exc}") from exc


def herdr_app_ls_safe() -> dict[str, Any] | None:
    if not shutil.which("herdr-app"):
        return None
    try:
        proc = run_cmd(["herdr-app", "ls"], check=False, timeout=5)
        if proc.returncode != 0 or not proc.stdout.strip():
            return None
        return json.loads(proc.stdout)
    except Exception:
        return None


def get_live_terminals() -> list[dict[str, Any]]:
    listing = hc_json(["ls"])
    raw_terms = listing if isinstance(listing, list) else listing.get("terminals", [])
    addrs = [t["address"] for t in raw_terms if isinstance(t, dict) and t.get("state") == "live"]
    if not addrs:
        return []

    def fetch(addr: str) -> dict[str, Any]:
        return hc_json(["get", addr])

    with ThreadPoolExecutor(max_workers=min(8, len(addrs))) as pool:
        return list(pool.map(fetch, addrs))


def build_pane_map(app_state: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    """Map terminal address -> {pane, space_id, space, tab_id, tab, space_active, tab_active}."""
    mapping: dict[str, dict[str, Any]] = {}
    if not app_state:
        return mapping
    for sp in app_state.get("spaces", []):
        for tab in sp.get("tabs", []):
            for term in tab.get("terminals", []):
                addr = term.get("terminal")
                if addr:
                    mapping[addr] = {
                        "pane": term.get("pane", ""),
                        "space_id": sp.get("id", ""),
                        "space": sp.get("name", ""),
                        "tab_id": tab.get("id", ""),
                        "tab": tab.get("name", ""),
                        "space_active": bool(sp.get("active")),
                        "tab_active": bool(tab.get("active")),
                    }
    return mapping


def path_matches_cwd(term_cwd_raw: str | None, cwd_hint: Path) -> int:
    """Return match score (2=exact, 1=nested project match excluding $HOME, 0=none)."""
    if not term_cwd_raw:
        return 0
    try:
        t_cwd = Path(term_cwd_raw).resolve()
        hint = cwd_hint.resolve()
    except OSError:
        return 0
    if t_cwd == hint:
        return 2
    home = Path.home().resolve()
    if t_cwd == home or hint == home:
        return 0
    if t_cwd.is_relative_to(hint) or hint.is_relative_to(t_cwd):
        return 1
    return 0


def resolve_role_terminal(
    role_arg: str,
    terms: list[dict[str, Any]] | None = None,
    *,
    space_hint: str | None = None,
    cwd_hint: Path | None = None,
    app_state: dict[str, Any] | None = None,
) -> dict[str, Any]:
    role = normalize_role(role_arg)
    live = terms if terms is not None else get_live_terminals()
    matches = [t for t in live if t.get("labels", {}).get("herd.role") == role]
    if not matches:
        raise HerdError(
            f"No live terminal labeled with herd.role={role}. "
            f"Run 'herd-ctl status' or 'herd-ctl label-current --auto' (or 'herd-ctl bootstrap').",
            code=3,
        )

    pane_map = build_pane_map(app_state if app_state is not None else herdr_app_ls_safe())

    if space_hint:
        sh = space_hint.strip().lower()
        filtered: list[dict[str, Any]] = []
        for m in matches:
            lbls = m.get("labels", {})
            pm = pane_map.get(m["address"], {})
            where_space = (lbls.get("where") or "").split(" / ")[0].strip().lower()
            candidates = {
                (lbls.get("herdr.space") or "").lower(),
                (pm.get("space_id") or "").lower(),
                (pm.get("space") or "").lower(),
                where_space,
            }
            if sh in candidates:
                filtered.append(m)
        if not filtered:
            raise HerdError(f"No live terminal labeled herd.role={role} in space '{space_hint}'.", code=3)
        matches = filtered

    if len(matches) == 1:
        return matches[0]

    caller_id = os.environ.get("HC_TERMINAL_ID", "").strip()
    caller_term = next((t for t in live if t.get("address") == caller_id), None) if caller_id else None
    caller_tab = (caller_term or {}).get("labels", {}).get("herdr.tab")
    caller_space = (caller_term or {}).get("labels", {}).get("herdr.space")

    def score(t: dict[str, Any]) -> tuple[int, int, int, int, int, int]:
        lbls = t.get("labels", {})
        pm = pane_map.get(t["address"], {})
        same_tab = 1 if (caller_tab and lbls.get("herdr.tab") == caller_tab) else 0
        same_space = 1 if (caller_space and lbls.get("herdr.space") == caller_space) else 0
        t_cwd = ((t.get("foreground") or {}).get("cwd")) or t.get("cwd")
        cwd_score = path_matches_cwd(t_cwd, cwd_hint) if cwd_hint else 0
        tab_act = 1 if pm.get("tab_active") else 0
        space_act = 1 if pm.get("space_active") else 0
        idle_pref = 1 if ((t.get("status") or {}).get("state") == "idle") else 0
        return (same_tab, same_space, cwd_score, tab_act, space_act, idle_pref)

    return max(matches, key=score)


def caller_identity(terms: list[dict[str, Any]] | None = None) -> tuple[str, str]:
    env_id = os.environ.get("HC_TERMINAL_ID", "").strip()
    if env_id:
        live = terms if terms is not None else get_live_terminals()
        for t in live:
            if t.get("address") == env_id:
                role = t.get("labels", {}).get("herd.role") or "caller"
                return env_id, role
        return env_id, "caller"
    try:
        orch = resolve_role_terminal("orchestrator", terms)
        return orch["address"], "orchestrator"
    except HerdError:
        return "orchestrator", "orchestrator"


def apply_role_labels(terminal_id: str, role: str, model_override: str | None = None) -> None:
    meta = ROLE_META[role]
    model_val = model_override or meta["model"]
    run_cmd(
        [
            "hc",
            "label",
            terminal_id,
            f"herd.role={role}",
            f"herd.panel={meta['panel']}",
            f"herd.agent={meta['agent']}",
            f"herd.model={model_val}",
        ]
    )


def detect_reviewer_model(term_info: dict[str, Any], screen: str = "") -> str:
    app_name = ((term_info.get("status") or {}).get("app") or "").lower()
    fg_name = ((term_info.get("foreground") or {}).get("name") or "").lower()
    argv = (term_info.get("foreground") or {}).get("argv") or []
    joined = " ".join(argv).lower()
    if app_name == "codex" or fg_name == "codex" or "codex" in joined:
        if "reviewer-ultra" in joined or "ultra" in joined:
            return "GPT-5.6 Terra (ULTRA)"
        return "GPT-5.6 Terra (MAX)"
    if "claude-opus-5-5" in joined or "Claude Opus 5.5" in screen:
        return "Claude Opus 5.5 (High)"
    if "claude-sonnet-5-5" in joined or "Claude Sonnet 5.5" in screen:
        return "Claude Sonnet 5.5 (High)"
    if "gemini-4-neon-xhigh" in joined or "Gemini 4 Neon (XHigh)" in screen:
        return "Gemini 4 Neon (XHigh)"
    return ROLE_META["reviewer"]["model"]


def cmd_label_current(args: argparse.Namespace) -> int:
    assignments: dict[str, str] = {}
    for role in ("orchestrator", "architect", "executor", "reviewer"):
        val = getattr(args, role)
        if val:
            assignments[role] = val

    screens: dict[str, str] = {}
    if args.auto or not assignments:
        app_state = herdr_app_ls_safe()
        terms = {t["address"]: t for t in get_live_terminals()}
        pane_terms: list[str] = []
        if app_state:
            for sp in app_state.get("spaces", []):
                if sp.get("active"):
                    for tab in sp.get("tabs", []):
                        if tab.get("active"):
                            pane_terms = [x["terminal"] for x in tab.get("terminals", []) if x.get("terminal")]

        unmatched_by_argv: list[str] = []
        # Pass 1: classify strictly from process / argv metadata first (never let scrollback override --model).
        for addr in pane_terms:
            t = terms.get(addr)
            if not t:
                continue
            app_name = ((t.get("status") or {}).get("app") or "").lower()
            fg_name = ((t.get("foreground") or {}).get("name") or "").lower()
            argv_tokens = [str(x).lower() for x in ((t.get("foreground") or {}).get("argv") or [])]
            argv_str = " ".join(argv_tokens)
            if (
                app_name == "codex"
                or fg_name == "codex"
                or "claude-sonnet-5-5" in argv_str
                or "claude-opus-5-5" in argv_str
                or "gemini-4-neon-xhigh" in argv_str
            ):
                if "reviewer" not in assignments:
                    assignments["reviewer"] = addr
                    continue
            elif (
                "gemini-4-carbon" in argv_str
                or "gemini-pro-orchestrator" in argv_tokens
            ):
                if "architect" not in assignments:
                    assignments["architect"] = addr
                    continue
            elif "gemini-4-hydrogen" in argv_str:
                if "executor" not in assignments:
                    assignments["executor"] = addr
                    continue
            elif "gemini-pro-orchestrator-neon" in argv_str or "gemini-4-neon" in argv_str:
                if "orchestrator" not in assignments:
                    assignments["orchestrator"] = addr
                    continue
            unmatched_by_argv.append(addr)

        # Pass 2: fallback to top 12 header lines only for panes without explicit --model/app metadata.
        for addr in unmatched_by_argv:
            screen = run_cmd(["hc", "read", addr, "--lines", "0"], check=False).stdout
            header = "\n".join(screen.splitlines()[:12])
            screens[addr] = header
            if (
                "Gemini 4 Carbon" in header
                or "Orchestrator (Carbon)" in header
            ) and "architect" not in assignments:
                assignments["architect"] = addr
            elif "Gemini 4 Hydrogen" in header and "executor" not in assignments:
                assignments["executor"] = addr
            elif "Orchestrator (Neon)" in header and "orchestrator" not in assignments:
                assignments["orchestrator"] = addr
            elif ("Claude Sonnet 5.5" in header or "Claude Opus 5.5" in header) and "reviewer" not in assignments:
                assignments["reviewer"] = addr

    if not assignments:
        raise HerdError("No terminal IDs provided and --auto found no matching panels.", code=2)

    terms_map = {t["address"]: t for t in get_live_terminals()}
    for role, tid in assignments.items():
        if tid not in terms_map:
            raise HerdError(f"Terminal '{tid}' for role '{role}' is not live.", code=3)
        scr = screens.get(tid) or (run_cmd(["hc", "read", tid, "--lines", "0"], check=False).stdout if role == "reviewer" else "")
        model_val = detect_reviewer_model(terms_map[tid], scr) if role == "reviewer" else None
        apply_role_labels(tid, role, model_override=model_val)
        print(f"Labeled {tid} -> herd.role={role} (panel {ROLE_META[role]['panel']})")
    return 0


def send_to_terminal(
    target_id: str,
    target_role: str,
    body: str,
    *,
    caller_id: str,
    caller_role: str,
    wait: bool = False,
    timeout: int | None = None,
    force: bool = False,
) -> None:
    info = hc_json(["get", target_id])
    state = (info.get("status") or {}).get("state")
    if state == "blocked" and not force:
        raise HerdError(
            f"Target {target_role} ({target_id}) is currently 'blocked' waiting for user input. "
            f"Inspect with 'hc read {target_id}' or pass --force.",
            code=9,
        )

    if wait:
        footer = (
            "[SYNC WAIT PROTOCOL: The caller is waiting synchronously for this turn to complete. "
            "Do NOT run hc send back to the caller while they wait; write your output artifact, "
            "run herd-ctl git-record, and finish your turn with a concise summary.]"
        )
    else:
        footer = (
            f"[REPLY PROTOCOL: When done or blocked, write your output artifact and run: "
            f"hc send {caller_id} \"<concise summary + artifact path>\"]"
        )

    payload = (
        f"[HERD HANDOFF | from={caller_id} ({caller_role}) -> to={target_id} ({target_role})]\n"
        f"{body.strip()}\n"
        f"{footer}"
    )
    cmd = ["hc", "send"]
    if force:
        cmd.append("--force")
    if wait:
        cmd.append("--wait")
        hc_wait_timeout = timeout if timeout is not None else 360
        cmd.extend(["--timeout", str(hc_wait_timeout)])
    cmd.extend([target_id, payload])
    sub_timeout = ((timeout if timeout is not None else 360) + 60) if wait else 60
    proc = run_cmd(cmd, timeout=sub_timeout)
    if proc.stdout.strip():
        print(proc.stdout.strip())


def cmd_send(args: argparse.Namespace) -> int:
    terms = get_live_terminals()
    target = resolve_role_terminal(args.role, terms, space_hint=args.space, cwd_hint=Path(args.cwd).resolve())
    role = normalize_role(args.role)
    cid, crole = caller_identity(terms)
    send_to_terminal(
        target["address"],
        role,
        args.message,
        caller_id=cid,
        caller_role=crole,
        wait=args.wait,
        timeout=args.timeout,
        force=args.force,
    )
    return 0


def cmd_resolve(args: argparse.Namespace) -> int:
    t = resolve_role_terminal(args.role, space_hint=args.space, cwd_hint=Path(args.cwd).resolve())
    print(t["address"])
    return 0


def wait_until_idle(addrs: list[str], *, timeout_s: int = 25) -> None:
    deadline = time.monotonic() + timeout_s
    pending = set(addrs)
    while pending and time.monotonic() < deadline:
        for addr in list(pending):
            try:
                info = hc_json(["get", addr])
                state = (info.get("status") or {}).get("state")
                if state == "idle":
                    pending.discard(addr)
                elif state == "blocked":
                    print(f"Warning: {addr} entered 'blocked' during startup; check 'hc read {addr}'.", file=sys.stderr)
                    pending.discard(addr)
            except Exception:
                pass
        if pending:
            time.sleep(0.5)
    if pending:
        print(f"Warning: timed out waiting for idle startup on: {', '.join(sorted(pending))}", file=sys.stderr)
