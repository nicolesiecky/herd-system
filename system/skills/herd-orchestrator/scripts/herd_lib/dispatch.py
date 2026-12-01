"""Structured dispatches (Architect, Executor, Intake, Reviewer), space bootstrap, status, and worktrees."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import time
import tomllib
from pathlib import Path
from typing import Any

from herd_lib.colab import colab_session_status, run_colab_maya
from herd_lib.core import (
    CODEX_CONFIG_FILE,
    DEFAULT_SCHEDULER_CONFIG,
    HERDR_SETTINGS_FILE,
    ROLE_META,
    HerdError,
    find_herd_root,
    load_scheduler_config,
    normalize_role,
    now_iso,
    run_cmd,
)
from herd_lib.herdr import (
    apply_role_labels,
    build_pane_map,
    caller_identity,
    get_live_terminals,
    hc_json,
    herdr_app_ls_safe,
    resolve_role_terminal,
    send_to_terminal,
    wait_until_idle,
)
from herd_lib.locks_git import (
    branch_slug,
    find_lock_conflicts,
    git_info_safe,
    herd_flock,
    init_project,
    next_seq_file,
    normalize_path_spec,
    parse_locks_md,
    redact_repo_path,
    resolve_git_main_repo,
    sanitize_herd_doc_text,
    worktrees_root_dir,
    write_locks_md,
)
from herd_lib.memory import resolve_obsidian_vault



def cmd_status(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    terms = get_live_terminals()
    app_state = herdr_app_ls_safe()
    pane_map = build_pane_map(app_state)

    roles_data: dict[str, Any] = {}
    for role, meta in ROLE_META.items():
        try:
            t = resolve_role_terminal(role, terms, space_hint=args.space, cwd_hint=cwd, app_state=app_state)
            addr = t["address"]
            pm = pane_map.get(addr, {})
            fg = t.get("foreground") or {}
            st = (t.get("status") or {}).get("state") or "plain"
            roles_data[role] = {
                "panel": int(meta["panel"]),
                "terminal": addr,
                "pane": pm.get("pane"),
                "agent": t.get("labels", {}).get("herd.agent") or meta["agent"],
                "model": t.get("labels", {}).get("herd.model") or meta["model"],
                "status": st,
                "foreground": fg.get("name"),
                "foreground_argv": fg.get("argv"),
                "cwd": fg.get("cwd") or t.get("cwd"),
                "where": t.get("labels", {}).get("where"),
            }
        except HerdError:
            roles_data[role] = {
                "panel": int(meta["panel"]),
                "terminal": None,
                "pane": None,
                "agent": meta["agent"],
                "model": meta["model"],
                "status": "unmapped",
            }

    locks = parse_locks_md(find_herd_root(cwd) / "LOCKS.md")
    payload = {"cwd": str(cwd), "space": args.space, "roles": roles_data, "locks": locks}
    if args.json:
        print(json.dumps(payload, indent=2))
        return 0

    print(f"Herd Status (cwd: {cwd}" + (f", space: {args.space})" if args.space else ")"))
    print("-" * 88)
    print(f"{'PANEL':<6} {'ROLE':<13} {'TERM':<6} {'STATUS':<10} {'MODEL':<26} {'CWD'}")
    print("-" * 88)
    for role in ("orchestrator", "architect", "executor", "reviewer"):
        d = roles_data[role]
        term = d["terminal"] or "-"
        st = d["status"]
        model = d["model"]
        tcwd = d.get("cwd") or "-"
        print(f"{d['panel']:<6} {role:<13} {term:<6} {st:<10} {model:<26} {tcwd}")
    print("-" * 88)
    if locks:
        print(f"Active Locks ({len(locks)}):")
        for r in locks:
            print(f"  - [{r['owner']}] {r['task_id']}: {r['paths']} ({r['acquired_at']}) {r.get('note', '')}")
    else:
        print(f"Active Locks: none ({find_herd_root(cwd) / 'LOCKS.md'})")
    return 0


def cmd_worktree(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    top, main_repo, repo_name = resolve_git_main_repo(cwd)

    if args.wt_action == "list":
        print(run_cmd(["git", "-C", str(main_repo), "worktree", "list"]).stdout.strip())
        return 0

    if args.wt_action == "new":
        branch = args.branch.strip()
        dest = worktrees_root_dir() / repo_name / branch_slug(branch)
        dest.parent.mkdir(parents=True, exist_ok=True)
        exists = run_cmd(
            ["git", "-C", str(main_repo), "show-ref", "--verify", "--quiet", f"refs/heads/{branch}"],
            check=False,
        ).returncode == 0
        if exists:
            run_cmd(["git", "-C", str(top), "worktree", "add", str(dest), branch], timeout=120)
        else:
            run_cmd(["git", "-C", str(top), "worktree", "add", "-b", branch, str(dest), args.base], timeout=120)
        init_project(dest, no_git=False)
        print(f"Created worktree: {dest} (branch: {branch})")
        if not args.no_space:
            space_name = args.space or f"{repo_name}/{branch}"
            bootstrap_space(
                folder=dest,
                space_name=space_name,
                tab_name="Agents",
                ultra=args.ultra,
                reviewer_backend=args.reviewer_backend,
            )
        return 0

    if args.wt_action == "remove":
        target = args.target.strip()
        wt_porcelain = run_cmd(["git", "-C", str(main_repo), "worktree", "list", "--porcelain"]).stdout
        chosen_path: str | None = None
        for block in wt_porcelain.split("\n\n"):
            lines = block.splitlines()
            wt_path = next((l[9:] for l in lines if l.startswith("worktree ")), None)
            wt_branch = next((l[7:].removeprefix("refs/heads/") for l in lines if l.startswith("branch ")), None)
            if wt_path and (wt_path == target or wt_branch == target or Path(wt_path).name == branch_slug(target)):
                chosen_path = wt_path
                break
        if not chosen_path:
            raise HerdError(f"Worktree '{target}' not found in {main_repo}.", code=3)
        cmd = ["git", "-C", str(main_repo), "worktree", "remove"]
        if args.force:
            cmd.append("--force")
        cmd.append(chosen_path)
        run_cmd(cmd, timeout=120)
        print(f"Removed worktree: {chosen_path}")
        return 0

    raise HerdError(f"Unknown worktree action: {args.wt_action}", code=2)


def dispatch_architect_impl(
    *,
    kind: str,
    target: str,
    cwd: Path,
    space_hint: str | None,
    wait: bool,
    timeout: int | None,
) -> None:
    herd_dir = find_herd_root(cwd)
    arch_dir = herd_dir / "arch"
    arch_dir.mkdir(parents=True, exist_ok=True)

    kind_map = {
        "plan-review": ("PLAN-REVIEW", "Independent Plan Review"),
        "arch": ("ADR", "Architecture Analysis & Design"),
        "db-security": ("DB-SECURITY", "Database & Security Deep Audit"),
        "hard-bug": ("RCA", "Hard Bug Root-Cause Analysis"),
    }
    out_prefix, title = kind_map[kind]
    req_id, req_file = next_seq_file(arch_dir, "REQ")
    seq_num = req_id.split("-")[1]
    out_file = arch_dir / f"{out_prefix}-{seq_num}.md"

    safe_cwd = redact_repo_path(cwd, cwd)
    safe_target = sanitize_herd_doc_text(str(target), cwd)
    safe_out = redact_repo_path(out_file, cwd)

    brief = (
        f"# {title} Request (`{req_id}`)\n\n"
        f"- **Kind**: `{kind}`\n"
        f"- **Workspace**: `{safe_cwd}`\n"
        f"- **Target**: `{safe_target}`\n"
        f"- **Requested At**: {now_iso()}\n"
        f"- **Expected Output Artifact**: `{safe_out}`\n\n"
        f"## Instructions\n"
        f"1. Activate skill `herd-architect`.\n"
        f"2. Run `herd-ctl git-history --cwd {safe_cwd}` and read `.herd/MEMORY.md` (if present) + `{safe_target}` directly.\n"
        f"3. Write your structured report to `{safe_out}` with verdict (`SOLID` | `REVISE_PLAN` | `REJECT_ARCHITECTURE` for plan/arch reviews, or root-cause/fix blueprint).\n"
        f"4. Record your artifact in Git via `herd-ctl git-record --cwd {safe_cwd} --role architect --task {req_id} --verdict <VERDICT> --summary \"{kind} {req_id}\"`.\n"
        f"5. Do NOT implement feature code on Neon's behalf.\n"
    )
    req_file.write_text(brief, encoding="utf-8")

    terms = get_live_terminals()
    target_term = resolve_role_terminal("architect", terms, space_hint=space_hint, cwd_hint=cwd)
    cid, crole = caller_identity(terms)
    msg = (
        f"Task `{req_id}` ({title}) in `{cwd}`.\n"
        f"Activate skill `herd-architect`, read `{req_file}` and target `{target}`, "
        f"write your structured analysis + verdict to `{out_file}`, and record in Git (`herd-ctl git-record --role architect`)."
    )
    send_to_terminal(
        target_term["address"],
        "architect",
        msg,
        caller_id=cid,
        caller_role=crole,
        wait=wait,
        timeout=timeout,
    )
    print(f"Dispatched {kind} -> architect ({target_term['address']}) | brief={req_file} | output={out_file}")


def cmd_dispatch_architect(args: argparse.Namespace) -> int:
    dispatch_architect_impl(
        kind=args.kind,
        target=args.target,
        cwd=Path(args.cwd).resolve(),
        space_hint=args.space,
        wait=args.wait,
        timeout=args.timeout,
    )
    return 0


def dispatch_executor_impl(
    *,
    task_id: str,
    files_csv: str,
    task_text: str,
    cwd: Path,
    space_hint: str | None,
    wait: bool,
    timeout: int | None,
) -> int:
    herd_dir = find_herd_root(cwd)
    tasks_dir = herd_dir / "tasks"
    tasks_dir.mkdir(parents=True, exist_ok=True)
    locks_path = herd_dir / "LOCKS.md"

    files = [normalize_path_spec(f, cwd) for f in files_csv.split(",") if f.strip()]
    if not files:
        raise HerdError("--files is required and must list exact disjoint files/paths.", code=2)

    with herd_flock(herd_dir):
        rows = parse_locks_md(locks_path)
        conflicts = find_lock_conflicts(rows, "executor", files, cwd)
        if conflicts:
            print("DISPATCH BLOCKED: target files overlap active non-executor lock(s):", file=sys.stderr)
            for row, cand, held in conflicts:
                print(
                    f"  - '{cand}' overlaps [{row['owner']}] task={row['task_id']} on '{held}'",
                    file=sys.stderr,
                )
            return 2

        rows = [r for r in rows if not (r["owner"] == "executor" and r["task_id"] == task_id)]
        rows.append(
            {
                "owner": "executor",
                "task_id": task_id,
                "paths": ", ".join(files),
                "acquired_at": now_iso(),
                "note": task_text[:80],
            }
        )
        write_locks_md(locks_path, rows)

    task_file = tasks_dir / f"{task_id}.md"
    safe_cwd = redact_repo_path(cwd, cwd)
    safe_task_text = sanitize_herd_doc_text(task_text, cwd)
    task_doc = (
        f"# Standalone Task (`{task_id}`)\n\n"
        f"- **Owner**: `executor` (Panel 3 — Gemini 4 Hydrogen)\n"
        f"- **Workspace**: `{safe_cwd}`\n"
        f"- **Allowed Files / Scope**: {', '.join(f'`{f}`' for f in files)}\n"
        f"- **Assigned At**: {now_iso()}\n\n"
        f"## Objective\n{safe_task_text}\n\n"
        f"## Mandatory Guardrails\n"
        f"1. Activate skill `herd-executor`.\n"
        f"2. Run `herd-ctl lock check --cwd {safe_cwd} --owner executor --files {','.join(files)}` before editing.\n"
        f"3. Touch ONLY the Allowed Files above. If this task overlaps Neon's active work, STOP immediately.\n"
        f"4. Run relevant tests/checks for your changes.\n"
        f"5. Record changes in Git via `herd-ctl git-record --cwd {safe_cwd} --role executor --task {task_id} --files {','.join(files)} --summary \"...\"`.\n"
        f"6. Release lock (`herd-ctl lock release --cwd {safe_cwd} --task {task_id}`) and report via `hc send`.\n"
    )
    task_file.write_text(task_doc, encoding="utf-8")

    terms = get_live_terminals()
    target = resolve_role_terminal("executor", terms, space_hint=space_hint, cwd_hint=cwd)
    cid, crole = caller_identity(terms)
    msg = (
        f"Standalone task `{task_id}` in `{cwd}`.\n"
        f"Activate skill `herd-executor` and read `{task_file}`.\n"
        f"Allowed files ONLY: {', '.join(files)}.\n"
        f"Objective: {task_text}\n"
        f"Verify lock (`herd-ctl lock check`), implement & test locally, commit with `herd-ctl git-record --role executor`, "
        f"and release lock (`herd-ctl lock release --cwd {cwd} --task {task_id}`)."
    )
    send_to_terminal(
        target["address"],
        "executor",
        msg,
        caller_id=cid,
        caller_role=crole,
        wait=wait,
        timeout=timeout,
    )
    print(f"Dispatched {task_id} -> executor ({target['address']}) | task={task_file} | locked={', '.join(files)}")
    return 0


def cmd_dispatch_executor(args: argparse.Namespace) -> int:
    return dispatch_executor_impl(
        task_id=args.task_id,
        files_csv=args.files,
        task_text=args.task,
        cwd=Path(args.cwd).resolve(),
        space_hint=args.space,
        wait=args.wait,
        timeout=args.timeout,
    )


def cmd_dispatch_intake(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", args.slug.strip()).strip("-") or "intake"
    herd_dir = find_herd_root(cwd)
    intake_dir = herd_dir / "intake"
    intake_dir.mkdir(parents=True, exist_ok=True)
    locks_path = herd_dir / "LOCKS.md"

    locked_paths = [
        f".herd/intake/{slug}-answers.json",
        f".herd/intake/{slug}-answers.md",
        f".herd/intake/{slug}-form.html",
    ]
    task_id = f"intake-{slug}"
    with herd_flock(herd_dir):
        rows = parse_locks_md(locks_path)
        conflicts = find_lock_conflicts(rows, "executor", locked_paths, cwd)
        if conflicts:
            print("INTAKE DISPATCH BLOCKED: lock conflict:", file=sys.stderr)
            for row, cand, held in conflicts:
                print(f"  - '{cand}' overlaps [{row['owner']}] task={row['task_id']} on '{held}'", file=sys.stderr)
            return 2
        rows = [r for r in rows if not (r["owner"] == "executor" and r["task_id"] == task_id)]
        rows.append(
            {
                "owner": "executor",
                "task_id": task_id,
                "paths": ", ".join(locked_paths),
                "acquired_at": now_iso(),
                "note": f"Real-data user intake ({slug})",
            }
        )
        write_locks_md(locks_path, rows)

    req_file = intake_dir / f"{slug}-req.md"
    ans_json = intake_dir / f"{slug}-answers.json"
    ans_md = intake_dir / f"{slug}-answers.md"
    schema_ref = redact_repo_path(args.schema, cwd) if args.schema else "(infer fields from project mock slots + topic)"
    topic = sanitize_herd_doc_text(
        args.topic or "Collect real personal/business data from the user to eliminate all MOCK placeholders.",
        cwd,
    )
    safe_cwd = redact_repo_path(cwd, cwd)
    safe_ans_json = redact_repo_path(ans_json, cwd)
    safe_ans_md = redact_repo_path(ans_md, cwd)

    req_file.write_text(
        f"# Real-Data User Intake Request (`{slug}`)\n\n"
        f"- **Owner**: `executor` (Panel 3 — Gemini 4 Hydrogen)\n"
        f"- **Workspace**: `{safe_cwd}`\n"
        f"- **Schema / Mock Slots**: `{schema_ref}`\n"
        f"- **Topic**: {topic}\n"
        f"- **Output JSON**: `{safe_ans_json}`\n"
        f"- **Output Summary**: `{safe_ans_md}`\n"
        f"- **Requested At**: {now_iso()}\n\n"
        f"## Instructions\n"
        f"1. Activate skill `herd-intake` (and `herd-executor`).\n"
        f"2. Present concise, structured questions to the user in Panel 3 (or local HTML form `.herd/intake/{slug}-form.html` if large).\n"
        f"3. Reject empty/mock placeholders (`Lorem`, `Acme`, fake stats).\n"
        f"4. Save verified answers to `{safe_ans_json}` and `{safe_ans_md}`.\n"
        f"5. Commit via `herd-ctl git-record --cwd {safe_cwd} --role executor --task {task_id} --files .herd/intake/{slug}-answers.json,.herd/intake/{slug}-answers.md --summary \"collect verified intake {slug}\"`.\n"
        f"6. Release lock (`herd-ctl lock release --cwd {safe_cwd} --task {task_id}`) and notify Neon via `hc send`.\n",
        encoding="utf-8",
    )

    terms = get_live_terminals()
    target = resolve_role_terminal("executor", terms, space_hint=args.space, cwd_hint=cwd)
    cid, crole = caller_identity(terms)
    msg = (
        f"Real-data user intake `{slug}` in `{cwd}`.\n"
        f"Activate skill `herd-intake`, read `{req_file}` and schema `{schema_ref}`, "
        f"run an interactive Q&A/form with the user in this panel, write verified `{ans_json}` + `{ans_md}`, "
        f"commit via `herd-ctl git-record --role executor`, and release lock `{task_id}`."
    )
    send_to_terminal(
        target["address"],
        "executor",
        msg,
        caller_id=cid,
        caller_role=crole,
        wait=args.wait,
        timeout=args.timeout,
    )
    print(f"Dispatched intake '{slug}' -> executor ({target['address']}) | req={req_file}")
    return 0


def _select_fresh_reviewer_target(
    *,
    backend_override: str | None,
    ultra: bool,
    reviewer_term: dict[str, Any] | None,
    is_codex_panel4: bool,
    is_gemini_panel4: bool,
    colab_client: str,
    colab_state: dict[str, Any] | None,
    seq_num: str,
) -> tuple[str, str, str, str]:
    """Resolve (requested_model, template_name, worker_name, handoff_role) for a fresh review worker."""
    if backend_override == "colab":
        mname = (colab_state or {}).get("model_name") or "glm53-flash-l"
        return (
            f"colab-maya ({mname})",
            "codex-colab-maya" if colab_client == "codex" else "claude-colab-maya",
            f"review-colab-{seq_num}",
            "reviewer-colab",
        )

    effective_backend = backend_override
    if effective_backend is None:
        if is_codex_panel4:
            effective_backend = "codex"
        elif is_gemini_panel4:
            effective_backend = "gemini"
        elif reviewer_term is not None:
            effective_backend = "claude"
        else:
            effective_backend = resolve_reviewer_backend()

    effective_ultra = bool(ultra)
    target_table = {
        ("gemini", False): (
            "gemini-4-carbon-high (Gemini Carbon Fallback)",
            "gemini-reviewer-carbon",
            f"review-gemini-{seq_num}",
            "reviewer-gemini",
        ),
        ("gemini", True): (
            "gemini-4-neon-xhigh (Gemini XHigh Gate)",
            "gemini-reviewer-xhigh",
            f"review-xhigh-{seq_num}",
            "reviewer-xhigh",
        ),
        ("codex", False): (
            "gpt-5.6-terra (MAX)",
            "codex-reviewer",
            f"review-codex-{seq_num}",
            "reviewer-codex",
        ),
        ("codex", True): (
            "gpt-5.6-terra (ULTRA)",
            "codex-reviewer-ultra",
            f"review-ultra-{seq_num}",
            "reviewer-ultra",
        ),
        ("claude", False): (
            "claude-sonnet-5-5-high (Claude Fallback)" if backend_override == "claude" else "Claude Sonnet 5.5 (High)",
            "claude-reviewer",
            f"review-claude-{seq_num}",
            "reviewer-claude",
        ),
        ("claude", True): (
            "claude-opus-5-5-high (Opus Gate)",
            "claude-reviewer-opus",
            f"review-opus-{seq_num}",
            "reviewer-opus",
        ),
    }
    return target_table[(effective_backend, effective_ultra)]


def dispatch_review_impl(
    *,
    cwd: Path,
    ultra: bool,
    base: str | None,
    scope: str | None,
    spec: str | None,
    space_hint: str | None,
    wait: bool,
    timeout: int | None,
    backend: str | None = None,
    colab_session: str = "herd-g4",
    colab_client: str = "claude",
    reuse_session: bool = False,
) -> None:
    herd_dir = find_herd_root(cwd)
    reviews_dir = herd_dir / "reviews"
    reviews_dir.mkdir(parents=True, exist_ok=True)

    backend_override = (backend or "").strip().lower() or None
    if reuse_session and backend_override == "colab":
        raise HerdError(
            "Cannot --reuse-session with --backend colab; Colab Maya reviews always run in fresh scoped sessions.",
            code=2,
        )

    colab_state: dict[str, Any] | None = None
    if backend_override == "colab":
        colab_state = colab_session_status(colab_session)
        if (
            not colab_state.get("configured")
            or not colab_state.get("server_ready")
            or not colab_state.get("auth_enforced")
        ):
            raise HerdError(
                f"Colab Maya session '{colab_session}' is not active/ready with Bearer auth enforced on loopback "
                f"(never auto-spawning billable G4 VM). Start it explicitly first:\n"
                f"  herd-ctl colab start --preset glm53-flash-l --session {colab_session}",
                code=1,
            )

    terms = get_live_terminals()
    cid, crole = caller_identity(terms)

    reviewer_term: dict[str, Any] | None = None
    try:
        reviewer_term = resolve_role_terminal("reviewer", terms, space_hint=space_hint, cwd_hint=cwd)
    except HerdError:
        reviewer_term = None

    if reuse_session and reviewer_term is None:
        raise HerdError(
            "Cannot --reuse-session: no live Panel 4 reviewer terminal found in this space.",
            code=1,
        )

    panel4_model_label = (
        (reviewer_term.get("labels", {}).get("herd.model", "") if reviewer_term else "")
        or ROLE_META["reviewer"]["model"]
    )
    panel4_fg = " ".join(((reviewer_term.get("foreground") or {}) if reviewer_term else {}).get("argv") or []).lower()
    panel4_app = (((reviewer_term.get("status") or {}) if reviewer_term else {}).get("app") or "").lower()
    panel4_upper = panel4_model_label.upper()
    is_codex_panel4 = bool(
        reviewer_term
        and (
            panel4_app == "codex"
            or "codex" in panel4_fg
            or "TERRA" in panel4_upper
            or "GPT-5.6" in panel4_upper
        )
    )
    is_gemini_panel4 = bool(
        reviewer_term
        and ("GEMINI" in panel4_upper or "CARBON" in panel4_upper or "NEON" in panel4_upper)
    )
    panel4_is_ultra = bool(
        reviewer_term and ("ULTRA" in panel4_upper or "OPUS" in panel4_upper or "XHIGH" in panel4_upper)
    )

    # Default to a fresh zero-context session on every review to avoid burning tokens on prior chats.
    fresh_context = not reuse_session
    spawn_bg = (
        fresh_context
        or reviewer_term is None
        or backend_override == "colab"
        or (backend_override == "gemini" and (not is_gemini_panel4 or (ultra and not panel4_is_ultra)))
        or (backend_override == "codex" and (not is_codex_panel4 or (ultra and not panel4_is_ultra)))
        or (backend_override == "claude" and (is_codex_panel4 or is_gemini_panel4 or (ultra and not panel4_is_ultra)))
        or (backend_override is None and ultra and not panel4_is_ultra)
    )

    req_id, req_file = next_seq_file(reviews_dir, "REQ")
    seq_num = req_id.split("-")[1]
    rev_id = f"REV-{seq_num}"
    rev_file = reviews_dir / f"{rev_id}.md"

    g = git_info_safe(cwd, base)
    template_name = ""
    worker_name = ""
    handoff_role = "reviewer"
    if spawn_bg:
        effort_mode = "ultra" if ultra else "standard"
        requested_model, template_name, worker_name, handoff_role = _select_fresh_reviewer_target(
            backend_override=backend_override,
            ultra=ultra,
            reviewer_term=reviewer_term,
            is_codex_panel4=is_codex_panel4,
            is_gemini_panel4=is_gemini_panel4,
            colab_client=colab_client,
            colab_state=colab_state,
            seq_num=seq_num,
        )
    else:
        effort_mode = "ultra" if (ultra or panel4_is_ultra) else "standard"
        requested_model = panel4_model_label

    spec_ref = spec or (str(herd_dir / "BRIEF.md") if (herd_dir / "BRIEF.md").exists() else "(none provided)")
    scope_text = scope or "Review uncommitted changes and/or specified ref for correctness, tests, security, and design."
    agent_flag = f" --agent {template_name}" if (spawn_bg and template_name) else ""
    safe_cwd = redact_repo_path(cwd, cwd)
    safe_spec_ref = redact_repo_path(spec_ref, cwd)
    safe_rev_file = redact_repo_path(rev_file, cwd)
    safe_scope_text = sanitize_herd_doc_text(scope_text, cwd)
    ctx_mode = "fresh" if spawn_bg else "reuse-session"
    brief = (
        f"# Independent Review Request (`{req_id}` -> `{rev_id}`)\n\n"
        f"- **Workspace**: `{safe_cwd}`\n"
        f"- **Git Branch / HEAD**: `{g['branch']}` @ `{g['head']}`\n"
        f"- **Base Ref**: `{base or 'HEAD (working tree + index)'}`\n"
        f"- **Requested Model / Mode**: `{requested_model}` (`context={ctx_mode}`)\n"
        f"- **Spec / Brief**: `{safe_spec_ref}`\n"
        f"- **Output Verdict File**: `{safe_rev_file}`\n\n"
        f"## Review Scope\n{safe_scope_text}\n\n"
        f"## Git Status Snapshot\n```text\n{g['status']}\n```\n\n"
        f"## Git Diff Stat Snapshot\n```text\n{g['diff_stat']}\n```\n\n"
        f"## Mandatory Independent Review Rules\n"
        f"1. Activate skill `herd-reviewer`.\n"
        f"2. Inspect recent repo history (`herd-ctl git-history --cwd {safe_cwd}`) and `.herd/MEMORY.md` if present.\n"
        f"3. Read the actual diff and source files independently; run tests/checks (and `npx impeccable detect` for UI diffs) yourself.\n"
        f"4. Do NOT edit project source files and do NOT implement Neon's features.\n"
        f"5. Write findings ordered by severity (`P0`, `P1`, `P2`, `Nit`) and clear verdict (`APPROVE` | `CHANGES_REQUESTED` | `BLOCKED`) to `{safe_rev_file}`.\n"
        f"6. Record your review in Git via `herd-ctl git-record --cwd {safe_cwd} --role reviewer{agent_flag} --task {rev_id} --verdict <VERDICT> --summary \"independent review {rev_id}\"`.\n"
    )
    req_file.write_text(brief, encoding="utf-8")

    prompt = (
        f"Independent review `{rev_id}` in `{cwd}` (mode: {effort_mode.upper()}, model: {requested_model}, context: {ctx_mode}).\n"
        f"Activate skill `herd-reviewer`, read `{req_file}`, inspect diffs/code/tests/security/design independently, "
        f"do NOT edit project code, write your structured verdict to `{rev_file}`, and record in Git (`herd-ctl git-record --role reviewer`)."
    )

    if spawn_bg:
        if handoff_role in ("reviewer-ultra", "reviewer-codex") or (
            handoff_role == "reviewer-colab" and colab_client == "codex"
        ):
            ensure_codex_trusted(cwd)
        if backend_override == "colab":
            act_res = run_colab_maya(["set-active-session", f"--session={colab_session}"], capture=True)
            if act_res.returncode != 0:
                raise HerdError(
                    act_res.stderr.strip() or f"Failed to select active Colab session '{colab_session}'",
                    code=1,
                )
        proto_line = (
            "[SYNC WAIT PROTOCOL: The caller is waiting synchronously via hc wait. "
            "Do NOT run hc send back to the caller; write your output artifact, run herd-ctl git-record, "
            "and end your turn with a concise summary.]"
            if wait
            else (
                f"[REPLY PROTOCOL: When done or blocked, write `{rev_file}` and run: "
                f"hc send {cid} \"<{rev_id} verdict + {rev_file}>\"]"
            )
        )
        full_prompt = (
            f"[HERD HANDOFF | from={cid} ({crole}) -> to={worker_name} ({handoff_role})]\n"
            f"{prompt}\n"
            f"{proto_line}"
        )
        run_res = hc_json(
            ["run", "--bg", "--name", worker_name, "--cwd", str(cwd), template_name, full_prompt]
        )
        fm = run_res.get("first_message") or {}
        if fm and fm.get("sent") is False:
            raise HerdError(
                f"Started {worker_name} ({run_res.get('address')}), but first message was not sent ({fm.get('reason')}). "
                f"Inspect with 'hc read {worker_name}'.",
                code=1,
            )
        print(
            f"Dispatched {handoff_role.upper()} review {rev_id} -> spawned {worker_name} ({run_res.get('address')}) "
            f"| context=fresh | brief={req_file} | output={rev_file}"
        )
        if wait:
            hc_wait_timeout = timeout if timeout is not None else 420
            wait_cmd = ["hc", "wait", worker_name, "--timeout", str(hc_wait_timeout)]
            wproc = run_cmd(wait_cmd, check=False, timeout=hc_wait_timeout + 60)
            if wproc.stdout.strip():
                print(wproc.stdout.strip())
            wait_done = wproc.returncode == 0
            if wait_done and wproc.stdout.strip():
                try:
                    wdata = json.loads(wproc.stdout)
                    if isinstance(wdata, dict) and (wdata.get("reason") == "timeout" or wdata.get("ended") is False):
                        wait_done = False
                except Exception:
                    if (
                        '"reason":"timeout"' in wproc.stdout
                        or '"ended":false' in wproc.stdout
                        or '"reason": "timeout"' in wproc.stdout
                    ):
                        wait_done = False
            if wait_done:
                run_cmd(["hc", "kill", worker_name], check=False, timeout=15)
                run_cmd(["hc", "rm", worker_name], check=False, timeout=15)
        return

    assert reviewer_term is not None
    send_to_terminal(
        reviewer_term["address"],
        "reviewer",
        prompt,
        caller_id=cid,
        caller_role=crole,
        wait=wait,
        timeout=timeout,
    )
    print(f"Dispatched {effort_mode.upper()} review {rev_id} -> reviewer ({reviewer_term['address']}) | context=reuse-session | brief={req_file} | output={rev_file}")


def cmd_dispatch_review(args: argparse.Namespace) -> int:
    dispatch_review_impl(
        cwd=Path(args.cwd).resolve(),
        ultra=args.ultra,
        base=args.base,
        scope=args.scope,
        spec=args.spec,
        space_hint=args.space,
        wait=args.wait,
        timeout=args.timeout,
        backend=args.backend,
        colab_session=getattr(args, "colab_session", "herd-g4"),
        colab_client=getattr(args, "colab_client", "claude"),
        reuse_session=getattr(args, "reuse_session", False),
    )
    return 0


def ensure_codex_trusted(folder: Path) -> None:
    """Idempotently ensure Codex trusts <folder> so non-interactive reviewer panels never block on trust prompts."""
    if not CODEX_CONFIG_FILE.is_file():
        return
    resolved = str(folder.resolve())
    raw = CODEX_CONFIG_FILE.read_text(encoding="utf-8")
    try:
        parsed = tomllib.loads(raw)
    except tomllib.TOMLDecodeError as exc:
        raise HerdError(f"Invalid TOML in {CODEX_CONFIG_FILE}: {exc}", code=1) from exc
    if resolved in (parsed.get("projects") or {}):
        return
    section = f"\n[projects.{json.dumps(resolved)}]\ntrust_level = \"trusted\"\n"
    updated = raw.rstrip() + "\n" + section
    try:
        tomllib.loads(updated)
    except tomllib.TOMLDecodeError as exc:
        raise HerdError(f"Generated invalid TOML for {CODEX_CONFIG_FILE}: {exc}", code=1) from exc
    tmp = CODEX_CONFIG_FILE.with_suffix(".toml.tmp")
    tmp.write_text(updated, encoding="utf-8")
    tmp.replace(CODEX_CONFIG_FILE)


def resolve_reviewer_backend(explicit: str | None = None, cfg_path: Path | None = None) -> str:
    val = (explicit or "").strip().lower()
    if not val:
        try:
            pol = load_scheduler_config(cfg_path or DEFAULT_SCHEDULER_CONFIG).get("policy") or {}
        except Exception:
            pol = {}
        val = str(pol.get("reviewer_backend") or "claude").strip().lower()
    if val not in ("claude", "codex", "gemini"):
        raise HerdError(f"Invalid reviewer backend '{val}'. Expected claude, codex, or gemini.", code=2)
    return val


def bootstrap_space(
    *,
    folder: Path,
    space_name: str | None,
    tab_name: str,
    ultra: bool,
    reviewer_backend: str | None = None,
    no_init: bool = False,
    show_changes: bool = False,
) -> None:
    if not shutil.which("herdr-app"):
        raise HerdError("herdr-app is not installed in PATH.", code=1)

    folder = folder.resolve()
    if not no_init:
        init_project(folder, no_git=False)

    backend = resolve_reviewer_backend(reviewer_backend)
    space_label = space_name or folder.name or "Herd"

    if backend == "codex":
        ensure_codex_trusted(folder)
        reviewer_args = [
            "codex",
            "--no-daemon",
            "-p",
            "reviewer-ultra" if ultra else "reviewer",
            "-a",
            "never",
            "-s",
            "workspace-write",
        ]
        vault_dir = resolve_obsidian_vault()
        if vault_dir.is_dir():
            reviewer_args.extend(["--add-dir", str(vault_dir)])
        reviewer_model_label = "GPT-5.6 Terra (ULTRA)" if ultra else "GPT-5.6 Terra (MAX)"
    elif backend == "gemini":
        reviewer_args = ["agy", "--model", "gemini-4-neon-xhigh", "--mode", "auto"]
        reviewer_model_label = "Gemini 4 Neon (XHigh)"
    else:
        reviewer_args = [
            "agy",
            "--model",
            "claude-opus-5-5-high" if ultra else "claude-sonnet-5-5-high",
            "--mode",
            "auto",
        ]
        reviewer_model_label = "Claude Opus 5.5 (High)" if ultra else "Claude Sonnet 5.5 (High)"

    def all_panes_in_tab(app_data: dict[str, Any], tab_id: str | None = None) -> list[dict[str, Any]]:
        for sp in app_data.get("spaces", []):
            if tab_id is None and not sp.get("active"):
                continue
            for tb in sp.get("tabs", []):
                if (tab_id and tb.get("id") == tab_id) or (tab_id is None and tb.get("active")):
                    return tb.get("terminals", [])
        return []

    run_cmd(
        [
            "herdr-app",
            "do",
            "space.new",
            json.dumps(
                {
                    "name": space_label,
                    "folder": str(folder),
                    "tab": tab_name,
                    "argv": ["agy", "--model", "gemini-pro-orchestrator-neon", "--mode", "auto"],
                }
            ),
        ]
    )
    time.sleep(0.5)
    app_data = json.loads(run_cmd(["herdr-app", "ls"]).stdout)
    active_sp = next((s for s in app_data.get("spaces", []) if s.get("active")), None)
    if not active_sp:
        raise HerdError("Could not find newly created active space in herdr-app ls.")
    active_tab = next((t for t in active_sp.get("tabs", []) if t.get("active")), None)
    if not active_tab or not active_tab.get("terminals"):
        raise HerdError("Could not find initial pane in newly created space.")

    tab_id = active_tab["id"]
    p1 = active_tab["terminals"][0]
    known_panes = {p1["pane"]}

    def split_and_find(pane_id: str, direction: str, argv: list[str]) -> dict[str, Any]:
        run_cmd(
            [
                "herdr-app",
                "do",
                "pane.split",
                json.dumps({"pane": pane_id, "direction": direction, "argv": argv}),
            ]
        )
        time.sleep(0.4)
        cur = json.loads(run_cmd(["herdr-app", "ls"]).stdout)
        for item in all_panes_in_tab(cur, tab_id):
            if item["pane"] not in known_panes:
                known_panes.add(item["pane"])
                return item
        raise HerdError(f"Split {direction} from {pane_id} did not produce a new pane.")

    # Top-Right: Panel 2 (Architect / Gemini 4 Carbon High)
    p2 = split_and_find(p1["pane"], "right", ["agy", "--model", "gemini-4-carbon-high", "--mode", "auto"])
    # Bottom-Left: Panel 3 (Executor / Gemini 4 Hydrogen XHigh)
    p3 = split_and_find(p1["pane"], "down", ["agy", "--model", "gemini-4-hydrogen-xhigh", "--mode", "auto"])
    # Bottom-Right: Panel 4 (Independent Reviewer / Claude Sonnet/Opus 5.5 or Codex/Gemini)
    p4 = split_and_find(p2["pane"], "down", reviewer_args)

    apply_role_labels(p1["terminal"], "orchestrator")
    apply_role_labels(p2["terminal"], "architect")
    apply_role_labels(p3["terminal"], "executor")
    apply_role_labels(
        p4["terminal"],
        "reviewer",
        model_override=reviewer_model_label,
    )
    run_cmd(["herdr-app", "do", "pane.focus", json.dumps({"pane": p1["pane"]})], check=False)
    if show_changes:
        run_cmd(["herdr-app", "do", "layout.show", json.dumps({"id": "panel"})], check=False)
        run_cmd(["herdr-app", "do", "layout.select", json.dumps({"stack": "panel-body", "child": "changes"})], check=False)

    wait_until_idle([p1["terminal"], p2["terminal"], p3["terminal"], p4["terminal"]], timeout_s=25)

    print(f"Bootstrapped 2x2 Herd space '{space_label}' ({folder}):")
    print(f"  Panel 1 (Orchestrator / Neon):      {p1['terminal']} ({p1['pane']})")
    print(f"  Panel 2 (Architect / Carbon High):  {p2['terminal']} ({p2['pane']})")
    print(f"  Panel 3 (Executor / Hydrogen):      {p3['terminal']} ({p3['pane']})")
    print(f"  Panel 4 (Reviewer / {reviewer_model_label}): {p4['terminal']} ({p4['pane']})")


def cmd_bootstrap(args: argparse.Namespace) -> int:
    folder = Path(args.folder).resolve()
    if args.worktree:
        top, main_repo, repo_name = resolve_git_main_repo(folder)
        dest = worktrees_root_dir() / repo_name / branch_slug(args.worktree)
        dest.parent.mkdir(parents=True, exist_ok=True)
        exists = run_cmd(
            ["git", "-C", str(main_repo), "show-ref", "--verify", "--quiet", f"refs/heads/{args.worktree}"],
            check=False,
        ).returncode == 0
        if exists:
            run_cmd(["git", "-C", str(top), "worktree", "add", str(dest), args.worktree], timeout=120)
        else:
            run_cmd(["git", "-C", str(top), "worktree", "add", "-b", args.worktree, str(dest), "HEAD"], timeout=120)
        bootstrap_space(
            folder=dest,
            space_name=args.space or f"{repo_name}/{args.worktree}",
            tab_name=args.tab,
            ultra=args.ultra,
            reviewer_backend=args.reviewer_backend,
            no_init=args.no_init,
            show_changes=args.show_changes,
        )
        return 0

    bootstrap_space(
        folder=folder,
        space_name=args.space,
        tab_name=args.tab,
        ultra=args.ultra,
        reviewer_backend=args.reviewer_backend,
        no_init=args.no_init,
        show_changes=args.show_changes,
    )
    return 0
