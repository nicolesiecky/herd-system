"""Atomic scope locking (.herd/LOCKS.md), Git initialization, history, worktrees, and GitHub CLI."""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from herd_lib.core import (
    HERD_GITIGNORE,
    HERDR_SETTINGS_FILE,
    LOCKS_HEADER,
    ROLE_META,
    SKILL_TEMPLATES_DIR,
    HerdError,
    find_herd_root,
    is_home_dir,
    normalize_role,
    now_iso,
    run_cmd,
)



def normalize_path_spec(raw: str, root: Path) -> str:
    val = raw.strip().replace("\\", "/")
    if not val:
        return "."
    p = Path(val)
    if p.is_absolute():
        try:
            val = str(p.resolve().relative_to(root.resolve())).replace("\\", "/")
        except ValueError:
            val = str(p.resolve()).replace("\\", "/")
    while val.startswith("./"):
        val = val[2:]
    val = posixpath.normpath(val) if not any(c in val for c in "*?[") else val.rstrip("/")
    return val or "."


def has_glob(spec: str) -> bool:
    return any(ch in spec for ch in ("*", "?", "["))


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    parts: list[str] = ["^"]
    i = 0
    n = len(pattern)
    while i < n:
        if pattern[i : i + 3] == "**/":
            parts.append("(?:.*/)?")
            i += 3
        elif pattern[i : i + 2] == "**":
            parts.append(".*")
            i += 2
        elif pattern[i] == "*":
            parts.append("[^/]*")
            i += 1
        elif pattern[i] == "?":
            parts.append("[^/]")
            i += 1
        else:
            parts.append(re.escape(pattern[i]))
            i += 1
    parts.append("$")
    return re.compile("".join(parts))


def non_glob_prefix(spec: str) -> str:
    segs = [s for s in spec.split("/") if s and s != "."]
    out: list[str] = []
    for seg in segs:
        if has_glob(seg):
            break
        out.append(seg)
    return "/".join(out) if out else "."


def specs_overlap(raw_a: str, raw_b: str, root: Path) -> bool:
    a = normalize_path_spec(raw_a, root)
    b = normalize_path_spec(raw_b, root)
    if a == b:
        return True
    if a in (".", "*", "**") or b in (".", "*", "**"):
        return True

    ga = has_glob(a)
    gb = has_glob(b)

    if not ga and not gb:
        pa = [] if a == "." else a.split("/")
        pb = [] if b == "." else b.split("/")
        return pa == pb[: len(pa)] or pb == pa[: len(pb)]

    if ga and not gb:
        if glob_to_regex(a).match(b) or glob_to_regex(a).match(f"{b}/__probe__"):
            return True
        pref_a = non_glob_prefix(a)
        if pref_a == ".":
            return b == "."
        pa = pref_a.split("/")
        pb = [] if b == "." else b.split("/")
        return pb == pa[: len(pb)]

    if gb and not ga:
        return specs_overlap(b, a, root)

    pref_a = non_glob_prefix(a)
    pref_b = non_glob_prefix(b)
    if pref_a == "." or pref_b == ".":
        return True
    return specs_overlap(pref_a, pref_b, root)


def parse_locks_md(locks_path: Path) -> list[dict[str, str]]:
    if not locks_path.exists():
        return []
    rows: list[dict[str, str]] = []
    for line in locks_path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped.startswith("|"):
            continue
        cells = [c.strip().replace("\\|", "|") for c in stripped.strip("|").split("|")]
        if len(cells) < 4:
            continue
        if cells[0].lower() == "owner" or set(cells[0]) <= {"-", ":"}:
            continue
        rows.append(
            {
                "owner": cells[0],
                "task_id": cells[1],
                "paths": cells[2],
                "acquired_at": cells[3],
                "note": cells[4] if len(cells) > 4 else "",
            }
        )
    return rows


def write_locks_md(locks_path: Path, rows: list[dict[str, str]]) -> None:
    def esc(val: str) -> str:
        return val.replace("|", "\\|").replace("\n", " ").strip()

    lines = [LOCKS_HEADER.rstrip("\n")]
    for r in rows:
        lines.append(
            f"| {esc(r['owner'])} | {esc(r['task_id'])} | {esc(r['paths'])} | {esc(r['acquired_at'])} | {esc(r.get('note', ''))} |"
        )
    content = "\n".join(lines) + "\n"
    tmp = locks_path.with_suffix(".md.tmp")
    tmp.write_text(content, encoding="utf-8")
    tmp.replace(locks_path)


@contextlib.contextmanager
def herd_flock(herd_dir: Path):
    herd_dir.mkdir(parents=True, exist_ok=True)
    flock_path = herd_dir / ".locks.flock"
    with flock_path.open("w", encoding="utf-8") as fh:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def find_lock_conflicts(
    rows: list[dict[str, str]],
    owner: str,
    files: list[str],
    root: Path,
) -> list[tuple[dict[str, str], str, str]]:
    conflicts: list[tuple[dict[str, str], str, str]] = []
    for row in rows:
        if row["owner"] == owner:
            continue
        held_paths = [p.strip() for p in row["paths"].split(",") if p.strip()]
        for cand in files:
            for held in held_paths:
                if specs_overlap(cand, held, root):
                    conflicts.append((row, cand, held))
    return conflicts


def cmd_lock(args: argparse.Namespace) -> int:
    root = Path(args.cwd).resolve()
    herd_dir = find_herd_root(root)
    locks_path = herd_dir / "LOCKS.md"

    if args.lock_action == "list":
        rows = parse_locks_md(locks_path)
        if args.json:
            print(json.dumps(rows, indent=2))
            return 0
        if not rows:
            print("No active locks.")
            return 0
        for r in rows:
            print(f"[{r['owner']}] {r['task_id']}: {r['paths']} ({r['acquired_at']}) {r.get('note', '')}")
        return 0

    if args.lock_action == "check":
        files = [f.strip() for f in args.files.split(",") if f.strip()]
        if not files:
            raise HerdError("--files must specify at least one path or glob.", code=2)
        with herd_flock(herd_dir):
            rows = parse_locks_md(locks_path)
        conflicts = find_lock_conflicts(rows, args.owner, files, root)
        if conflicts:
            print(f"LOCK CONFLICT for owner={args.owner}:", file=sys.stderr)
            for row, cand, held in conflicts:
                print(
                    f"  - '{cand}' overlaps lock held by [{row['owner']}] task={row['task_id']} on '{held}' ({row.get('note', '')})",
                    file=sys.stderr,
                )
            return 2
        print(f"CLEAR: no overlapping locks for owner={args.owner} on {', '.join(files)}")
        return 0

    if args.lock_action == "acquire":
        files = [normalize_path_spec(f, root) for f in args.files.split(",") if f.strip()]
        if not files:
            raise HerdError("--files must specify at least one path or glob.", code=2)
        with herd_flock(herd_dir):
            rows = parse_locks_md(locks_path)
            conflicts = find_lock_conflicts(rows, args.owner, files, root)
            if conflicts:
                print(f"LOCK REFUSED for owner={args.owner} task={args.task}:", file=sys.stderr)
                for row, cand, held in conflicts:
                    print(
                        f"  - '{cand}' overlaps active lock [{row['owner']}] task={row['task_id']} on '{held}'",
                        file=sys.stderr,
                    )
                return 2
            rows = [r for r in rows if not (r["owner"] == args.owner and r["task_id"] == args.task)]
            rows.append(
                {
                    "owner": args.owner,
                    "task_id": args.task,
                    "paths": ", ".join(files),
                    "acquired_at": now_iso(),
                    "note": args.note or "",
                }
            )
            write_locks_md(locks_path, rows)
        print(f"LOCK ACQUIRED: [{args.owner}] {args.task} -> {', '.join(files)}")
        return 0

    if args.lock_action == "release":
        if not args.task and not args.owner:
            raise HerdError("Specify --task <id> or --owner <owner> to release.", code=2)
        with herd_flock(herd_dir):
            rows = parse_locks_md(locks_path)
            kept: list[dict[str, str]] = []
            removed = 0
            for r in rows:
                match_task = args.task and r["task_id"] == args.task
                match_owner = args.owner and r["owner"] == args.owner
                if (
                    (args.task and args.owner and match_task and match_owner)
                    or (args.task and not args.owner and match_task)
                    or (args.owner and not args.task and match_owner)
                ):
                    removed += 1
                else:
                    kept.append(r)
            write_locks_md(locks_path, kept)
        print(f"Released {removed} lock(s).")
        return 0

    raise HerdError(f"Unknown lock action: {args.lock_action}", code=2)


def git_is_repo(cwd: Path) -> bool:
    p = run_cmd(["git", "-C", str(cwd), "rev-parse", "--is-inside-work-tree"], check=False)
    return p.returncode == 0 and p.stdout.strip() == "true"


def git_repo_top(cwd: Path) -> Path:
    if is_home_dir(cwd):
        raise HerdError("Refusing Git operation directly in $HOME.", code=2)
    p = run_cmd(["git", "-C", str(cwd), "rev-parse", "--show-toplevel"], check=False)
    if p.returncode != 0 or not p.stdout.strip():
        raise HerdError(f"{cwd} is not inside a Git repository. Run 'herd-ctl init {cwd}' first.", code=2)
    top = Path(p.stdout.strip()).resolve()
    if is_home_dir(top):
        raise HerdError("Refusing Git operation against $HOME repository.", code=2)
    return top


def git_dirty_paths(repo_top: Path, scope_paths: list[str]) -> list[str]:
    cmd = ["git", "-C", str(repo_top), "status", "--porcelain", "-z", "--untracked-files=all"]
    if scope_paths:
        cmd.extend(["--", *scope_paths])
    proc = subprocess.run(cmd, text=False, capture_output=True)
    if proc.returncode != 0:
        raise HerdError(f"git status failed: {proc.stderr.decode('utf-8', 'replace')}", code=1)
    tokens = proc.stdout.split(b"\x00")
    out: list[str] = []
    i = 0
    while i < len(tokens):
        entry = tokens[i]
        if not entry:
            i += 1
            continue
        if len(entry) >= 4:
            status = entry[:2].decode("ascii", "replace")
            path_str = entry[3:].decode("utf-8", "replace")
            out.append(path_str)
            if status[0] in ("R", "C") or status[1] in ("R", "C"):
                i += 1  # skip old path token
        i += 1
    return out


def sanitize_herd_doc_text(text: str, cwd: Path) -> str:
    """Replace exact repo/HOME paths with boundary awareness so committed .herd/*.md stay portable."""
    cwd_str = str(cwd.resolve())
    home_str = str(Path.home().resolve())
    out = text
    if cwd_str and cwd_str != "/":
        out = out.replace(cwd_str + "/", "")
        out = re.sub(rf"{re.escape(cwd_str)}(?=$|[\s`\"'),;:])", ".", out)
    if home_str and home_str != "/":
        out = out.replace(home_str + "/", "$HOME/")
        out = re.sub(rf"{re.escape(home_str)}(?=$|[\s`\"'),;:])", "$HOME", out)
    return out


def redact_repo_path(target: Path | str, cwd: Path) -> str:
    """Format a path inside cwd as '.' or relative POSIX path, and mask $HOME otherwise."""
    raw = str(target)
    if raw == "(none provided)" or raw.startswith("("):
        return raw
    try:
        resolved_cwd = cwd.resolve()
        resolved_t = Path(raw).resolve()
        if resolved_t == resolved_cwd:
            return "."
        return resolved_t.relative_to(resolved_cwd).as_posix()
    except (ValueError, OSError):
        return sanitize_herd_doc_text(raw, cwd)


def init_project(root: Path, *, no_git: bool = False) -> Path:
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    herd_dir = find_herd_root(root)
    for sub in ("arch", "tasks", "reviews", "intake"):
        (herd_dir / sub).mkdir(parents=True, exist_ok=True)

    git_note = "kept existing git repo"
    if is_home_dir(root):
        git_note = "skipped auto git-init in $HOME (safety guard)"
    elif not no_git and not git_is_repo(root):
        run_cmd(["git", "-C", str(root), "init", "-b", "main"])
        git_note = "initialized git repository (branch: main)"

    gitignore = herd_dir / ".gitignore"
    if not gitignore.exists():
        gitignore.write_text(HERD_GITIGNORE, encoding="utf-8")

    created: list[str] = []
    skipped: list[str] = []
    for fname in ("BRIEF.md", "PLAN.md", "STATE.md", "LOCKS.md", "MEMORY.md"):
        dest = herd_dir / fname
        if dest.exists():
            skipped.append(fname)
            continue
        src = SKILL_TEMPLATES_DIR / fname
        if src.exists():
            text = src.read_text(encoding="utf-8")
            text = text.replace("<path>", redact_repo_path(root, root)).replace("<timestamp>", now_iso())
            dest.write_text(text, encoding="utf-8")
        elif fname == "LOCKS.md":
            dest.write_text(LOCKS_HEADER, encoding="utf-8")
        else:
            dest.write_text(f"# {fname}\n", encoding="utf-8")
        created.append(fname)

    print(f"Initialized {herd_dir} ({git_note})")
    if created:
        print(f"  Created: {', '.join(created)}")
    if skipped:
        print(f"  Kept existing: {', '.join(skipped)}")
    return herd_dir


def cmd_init(args: argparse.Namespace) -> int:
    init_project(Path(args.dir).resolve(), no_git=args.no_git)
    return 0


def infer_git_record_agent(role: str, explicit_agent: str | None, repo_top: Path) -> str:
    if explicit_agent and explicit_agent.strip():
        return explicit_agent.strip().splitlines()[0].strip()
    tid = os.environ.get("HC_TERMINAL_ID", "").strip()
    if tid and shutil.which("hc"):
        proc = run_cmd(["hc", "get", tid, "--json"], check=False, timeout=3)
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                data = json.loads(proc.stdout)
            except Exception:
                data = {}
            if isinstance(data, dict):
                term_cwd_raw = str(
                    data.get("cwd") or (data.get("foreground") or {}).get("cwd") or ""
                ).strip()
                in_target_repo = False
                if term_cwd_raw:
                    try:
                        resolved_term = Path(term_cwd_raw).resolve()
                        resolved_top = repo_top.resolve()
                        in_target_repo = (
                            resolved_term == resolved_top or resolved_top in resolved_term.parents
                        )
                    except Exception:
                        in_target_repo = False
                if in_target_repo:
                    tmpl = str(data.get("template") or "").strip()
                    labels = data.get("labels") or {}
                    lbl_role = str(labels.get("herd.role") or "").strip()
                    lbl_agent = str(labels.get("herd.agent") or "").strip()
                    if role == "reviewer" and tmpl.startswith(
                        ("gemini-reviewer", "claude-reviewer", "codex-reviewer")
                    ):
                        return tmpl
                    if role == "architect" and tmpl == "carbon-architect":
                        return "carbon"
                    if lbl_role == role and lbl_agent:
                        return lbl_agent
    return ROLE_META[role]["agent"]


def cmd_git_history(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    repo_top = git_repo_top(cwd)
    has_commits = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--verify", "HEAD"], check=False)
    if has_commits.returncode != 0:
        print("No git commits yet.")
        return 0

    cmd = [
        "git",
        "-C",
        str(repo_top),
        "log",
        f"-n{args.limit}",
        "--date=short",
        "--format=%h\t%ad\t%s\t%(trailers:key=Herd-Role,valueonly,separator=/)\t%(trailers:key=Herd-Verdict,valueonly,separator=/)",
    ]
    if args.herd_only:
        cmd.extend(["--", ".herd"])
    out = run_cmd(cmd).stdout.strip()
    if not out:
        print("No matching git commits.")
        return 0
    print(f"{'SHA':<9} {'DATE':<11} {'ROLE':<13} {'VERDICT':<20} {'SUBJECT'}")
    print("-" * 88)
    for line in out.splitlines():
        parts = line.split("\t")
        sha = parts[0] if len(parts) > 0 else "-"
        date = parts[1] if len(parts) > 1 else "-"
        subj = parts[2] if len(parts) > 2 else ""
        role = (parts[3] if len(parts) > 3 else "").strip() or "-"
        verdict = (parts[4] if len(parts) > 4 else "").strip() or "-"
        print(f"{sha:<9} {date:<11} {role:<13} {verdict:<20} {subj}")

    if getattr(args, "github", False) and shutil.which("gh"):
        rem = run_cmd(["git", "-C", str(repo_top), "remote", "get-url", "origin"], check=False)
        rem_url = rem.stdout.strip().lower()
        if rem.returncode == 0 and rem_url and ("github.com" in rem_url or bool(os.environ.get("GH_HOST"))):
            iss = run_cmd(["gh", "issue", "list", "--limit", "10"], cwd=repo_top, check=False, timeout=20)
            prs = run_cmd(["gh", "pr", "list", "--limit", "10"], cwd=repo_top, check=False, timeout=20)
            if iss.returncode == 0:
                print("\nOpen GitHub Issues:")
                print(iss.stdout.strip() or "  (none)")
            if prs.returncode == 0:
                print("\nOpen GitHub Pull Requests:")
                print(prs.stdout.strip() or "  (none)")
    return 0


def worktrees_root_dir() -> Path:
    default_root = Path.home() / ".herdr" / "worktrees"
    if HERDR_SETTINGS_FILE.exists():
        try:
            data = json.loads(HERDR_SETTINGS_FILE.read_text(encoding="utf-8"))
            raw = ((data.get("worktrees") or {}).get("directory") or "").strip()
            if raw:
                return Path(os.path.expanduser(raw)).resolve()
        except Exception:
            pass
    return default_root.resolve()


def _safe_slug(raw: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", raw.strip()).strip("-")
    if cleaned in ("", ".", "..") or all(ch == "." for ch in cleaned):
        return fallback
    return cleaned


def branch_slug(branch: str) -> str:
    return _safe_slug(branch, "worktree")


def resolve_git_main_repo(cwd: Path) -> tuple[Path, Path, str]:
    top = git_repo_top(cwd)
    common_raw = run_cmd(["git", "-C", str(top), "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip()
    common = Path(common_raw).resolve()
    main_repo = common.parent if common.name == ".git" else common
    return top, main_repo, main_repo.name


def latest_md_file(directory: Path, pattern: str) -> Path | None:
    if not directory.is_dir():
        return None
    matches = sorted(directory.glob(pattern))
    return matches[-1] if matches else None


def append_state_link(cwd: Path, heading: str, line: str) -> None:
    state_file = find_herd_root(cwd) / "STATE.md"
    if not state_file.exists():
        return
    text = state_file.read_text(encoding="utf-8")
    if line in text:
        return
    section = f"## {heading}"
    if section in text:
        text = text.rstrip() + f"\n- {line}\n"
    else:
        text = text.rstrip() + f"\n\n{section}\n- {line}\n"
    state_file.write_text(text, encoding="utf-8")


def _infer_issue_from_branch(repo_top: Path) -> str | None:
    proc = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--abbrev-ref", "HEAD"], check=False)
    if proc.returncode != 0:
        return None
    branch = proc.stdout.strip()
    m = re.match(r"^(?:feat|fix|refactor|docs|chore|test|perf)/(\d+)(?:-|$)", branch)
    return m.group(1) if m else None


def _normalize_issue_num(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = raw.strip().lstrip("#")
    if not cleaned:
        return None
    if not re.fullmatch(r"\d+", cleaned):
        raise HerdError(f"Invalid GitHub issue number '{raw}'. Expected digits (e.g. 12).", code=2)
    return cleaned


def _validate_cli_ref(raw: str | None, flag_name: str) -> str | None:
    """Reject empty refs, whitespace/newlines, or leading hyphens that could inject CLI flags."""
    if raw is None:
        return None
    cleaned = raw.strip()
    if not cleaned or cleaned.startswith("-") or any(c in cleaned for c in ("\n", "\r", "\x00")) or any(ch.isspace() for ch in cleaned):
        raise HerdError(f"Invalid {flag_name} '{raw}'. Must be a non-empty ref/number not starting with '-'.", code=2)
    return cleaned


def _read_sanitized_body_file(body_file: str, repo_top: Path) -> str:
    raw_p = Path(body_file).expanduser()
    p = raw_p if raw_p.is_file() else (repo_top / raw_p if not raw_p.is_absolute() else raw_p)
    p = p.resolve()
    if not p.is_file():
        raise HerdError(f"Body file not found: {p}", code=2)
    return sanitize_herd_doc_text(p.read_text(encoding="utf-8"), repo_top)


def _latest_review_verdict(herd_dir: Path) -> tuple[Path, int, str] | None:
    rev_rep = latest_md_file(herd_dir / "reviews", "REV-*.md")
    if not rev_rep:
        return None
    m_num = re.match(r"^REV-(\d+)\.md$", rev_rep.name)
    rev_num = int(m_num.group(1)) if m_num else 0
    text = rev_rep.read_text(encoding="utf-8")

    # Anchor strictly to "## Verdict" heading first so later body prose never masks a header verdict.
    heading_match = re.search(r"(?im)^##\s*Verdict\s*\n+([^\n]+)", text)
    if heading_match:
        tok = re.match(
            r"^\s*(?:[-*]\s*)?(?:[`*]{0,4}Verdict[`*]{0,4}\s*:\s*)?[`*]{0,4}(APPROVE|CHANGES_REQUESTED|BLOCKED)[`*]{0,4}\b",
            heading_match.group(1),
            re.I,
        )
        return rev_rep, rev_num, tok.group(1).upper() if tok else "UNKNOWN"

    head_lines = "\n".join(text.splitlines()[:25])
    line_match = re.search(
        r"(?im)^(?:[-*]\s*)?[`*]{0,4}Verdict[`*]{0,4}\s*:\s*[`*]{0,4}(APPROVE|CHANGES_REQUESTED|BLOCKED)[`*]{0,4}\b",
        head_lines,
    )
    if line_match:
        return rev_rep, rev_num, line_match.group(1).upper()
    return rev_rep, rev_num, "UNKNOWN"


def _highest_req_seq(reviews_dir: Path) -> int:
    if not reviews_dir.is_dir():
        return 0
    max_num = 0
    for p in reviews_dir.iterdir():
        m = re.match(r"^REQ-(\d+)\.md$", p.name)
        if m:
            max_num = max(max_num, int(m.group(1)))
    return max_num


def _verify_pr_merge_review_gate(repo_top: Path, *, explicit_base: str | None) -> None:
    herd_dir = find_herd_root(repo_top)
    latest_rev = _latest_review_verdict(herd_dir)
    if latest_rev is None:
        raise HerdError(
            "Cannot merge PR: no independent REV-*.md review found in .herd/reviews/ (run `herd-ctl dispatch-review` or pass --force).",
            code=2,
        )
    rev_path, rev_num, verdict = latest_rev
    if verdict != "APPROVE":
        raise HerdError(
            f"Cannot merge PR: latest independent review {rev_path.name} is {verdict} (requires APPROVE; fix & re-review, or pass --force).",
            code=2,
        )

    max_req = _highest_req_seq(herd_dir / "reviews")
    if max_req > rev_num:
        raise HerdError(
            f"Cannot merge PR: pending unanswered review request REQ-{max_req:03d}.md postdates {rev_path.name}.",
            code=2,
        )

    base_ref = explicit_base
    if not base_ref:
        for cand in ("origin/main", "main", "origin/master", "master"):
            chk = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--verify", "--quiet", cand], check=False)
            if chk.returncode == 0:
                base_ref = cand
                break
    if base_ref:
        cur_branch = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--abbrev-ref", "HEAD"], check=False).stdout.strip()
        base_sha = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--verify", "--quiet", base_ref], check=False).stdout.strip()
        head_sha = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--verify", "--quiet", "HEAD"], check=False).stdout.strip()
        mb = run_cmd(["git", "-C", str(repo_top), "merge-base", base_ref, "HEAD"], check=False).stdout.strip()
        if cur_branch != base_ref and base_sha and head_sha and mb and head_sha != mb:
            rev_rel = rev_path.resolve().relative_to(repo_top).as_posix()
            committed_on_branch = run_cmd(
                ["git", "-C", str(repo_top), "diff", "--name-only", mb, "HEAD", "--", rev_rel],
                check=False,
            ).stdout.strip()
            dirty_or_untracked = run_cmd(
                ["git", "-C", str(repo_top), "status", "--porcelain", "--", rev_rel],
                check=False,
            ).stdout.strip()
            if not committed_on_branch and not dirty_or_untracked:
                raise HerdError(
                    f"Cannot merge PR: {rev_path.name} was inherited unchanged from '{base_ref}' before this branch's commits; run a fresh review on this branch (or pass --force).",
                    code=2,
                )


def compose_pr_body(cwd: Path, base: str | None, *, issue: str | None = None, summary: str | None = None) -> str:
    safe_base = _validate_cli_ref(base, "--base")
    herd_dir = find_herd_root(cwd)
    parts: list[str] = []
    norm_issue = _normalize_issue_num(issue)
    if norm_issue:
        parts.append(f"Closes #{norm_issue}")
    if summary:
        parts.append("## Summary\n" + sanitize_herd_doc_text(summary.strip(), cwd))

    brief = herd_dir / "BRIEF.md"
    if brief.exists():
        raw_brief = "\n".join(brief.read_text(encoding="utf-8").splitlines()[:25])
        parts.append("## Brief Summary\n" + sanitize_herd_doc_text(raw_brief, cwd))

    arch_rep = latest_md_file(herd_dir / "arch", "PLAN-REVIEW-*.md") or latest_md_file(herd_dir / "arch", "ADR-*.md")
    if arch_rep:
        raw_arch = "\n".join(arch_rep.read_text(encoding="utf-8").splitlines()[:40])
        parts.append(f"## Panel 2 Architect Report (`{arch_rep.name}`)\n" + sanitize_herd_doc_text(raw_arch, cwd))

    rev_rep = latest_md_file(herd_dir / "reviews", "REV-*.md")
    if rev_rep:
        raw_rev = "\n".join(rev_rep.read_text(encoding="utf-8").splitlines()[:60])
        parts.append(f"## Panel 4 Independent Review (`{rev_rep.name}`)\n" + sanitize_herd_doc_text(raw_rev, cwd))

    ref_range = f"{safe_base}..HEAD" if safe_base else "HEAD"
    log_p = run_cmd(["git", "-C", str(cwd), "log", ref_range, "-n15", "--oneline"], check=False)
    if log_p.returncode == 0 and log_p.stdout.strip():
        parts.append("## Commits\n```text\n" + sanitize_herd_doc_text(log_p.stdout.strip(), cwd) + "\n```")

    return "\n\n".join(parts) or "Automated Herd PR."


def _require_github_origin(repo_top: Path) -> None:
    if not shutil.which("gh"):
        raise HerdError("'gh' CLI not found in PATH.", code=1)
    remote = run_cmd(["git", "-C", str(repo_top), "remote", "get-url", "origin"], check=False)
    if remote.returncode != 0 or not remote.stdout.strip():
        raise HerdError(f"Repository {repo_top} has no 'origin' remote configured.", code=2)


def cmd_pr(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    repo_top = git_repo_top(cwd)

    if args.pr_action == "ls":
        _require_github_origin(repo_top)
        proc = run_cmd(["gh", "pr", "list", "--limit", str(args.limit), "--state", args.state], cwd=repo_top, timeout=30)
        print(proc.stdout.strip() or "No pull requests.")
        return 0

    if args.pr_action == "create":
        _require_github_origin(repo_top)
        safe_base = _validate_cli_ref(args.base, "--base")
        cmd = ["gh", "pr", "create"]
        if args.title:
            cmd.extend(["--title", args.title])
        if safe_base:
            cmd.extend(["--base", safe_base])
        if args.draft:
            cmd.append("--draft")
        issue_ref = getattr(args, "issue", None)
        if not issue_ref and not getattr(args, "no_auto_issue", False):
            issue_ref = _infer_issue_from_branch(repo_top)
        if args.body_file:
            cmd.extend(["--body", _read_sanitized_body_file(args.body_file, repo_top)])
        else:
            cmd.extend(
                [
                    "--body",
                    compose_pr_body(
                        repo_top,
                        safe_base,
                        issue=issue_ref,
                        summary=getattr(args, "body", None),
                    ),
                ]
            )
        proc = run_cmd(cmd, cwd=repo_top, timeout=60)
        url = proc.stdout.strip()
        print(url)
        if url:
            append_state_link(repo_top, "GitHub Links", f"PR: {url} ({now_iso()})")
        return 0

    if args.pr_action == "comment":
        _require_github_origin(repo_top)
        safe_pr = _validate_cli_ref(args.pr, "--pr")
        cmd = ["gh", "pr", "comment"]
        if safe_pr:
            cmd.append(safe_pr)
        if args.body_file:
            cmd.extend(["--body", _read_sanitized_body_file(args.body_file, repo_top)])
        elif args.body:
            cmd.extend(["--body", sanitize_herd_doc_text(args.body, repo_top)])
        else:
            raise HerdError("Provide --body or --body-file.", code=2)
        proc = run_cmd(cmd, cwd=repo_top, timeout=60)
        if proc.stdout.strip():
            print(proc.stdout.strip())
        return 0

    if args.pr_action == "merge":
        _require_github_origin(repo_top)
        safe_pr = _validate_cli_ref(args.pr, "--pr")
        safe_base = _validate_cli_ref(getattr(args, "base", None), "--base")
        if not getattr(args, "force", False):
            _verify_pr_merge_review_gate(repo_top, explicit_base=safe_base)
        cmd = ["gh", "pr", "merge"]
        if safe_pr:
            cmd.append(safe_pr)
        cmd.append(f"--{args.strategy}")
        if args.delete_branch:
            cmd.append("--delete-branch")
        proc = run_cmd(cmd, cwd=repo_top, timeout=60)
        if proc.stdout.strip():
            print(proc.stdout.strip())
        append_state_link(repo_top, "GitHub Links", f"Merged PR ({safe_pr or 'current-branch'}, strategy={args.strategy}) at {now_iso()}")
        return 0

    raise HerdError(f"Unknown pr action: {args.pr_action}", code=2)


def cmd_issue(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    repo_top = git_repo_top(cwd)
    _require_github_origin(repo_top)

    if args.issue_action == "create":
        cmd = ["gh", "issue", "create", "--title", args.title]
        if args.body_file:
            cmd.extend(["--body", _read_sanitized_body_file(args.body_file, repo_top)])
        else:
            body_text = sanitize_herd_doc_text(
                args.body or f"Created via `herd-ctl issue create` at {now_iso()}.",
                repo_top,
            )
            cmd.extend(["--body", body_text])
        if args.label:
            for lbl in args.label.split(","):
                if lbl.strip():
                    cmd.extend(["--label", lbl.strip()])
        proc = run_cmd(cmd, cwd=repo_top, timeout=60)
        url = proc.stdout.strip()
        print(url)
        if url:
            append_state_link(repo_top, "GitHub Links", f"Issue ({args.title}): {url}")
        return 0

    if args.issue_action == "ls":
        proc = run_cmd(
            ["gh", "issue", "list", "--limit", str(args.limit), "--state", getattr(args, "state", "open")],
            cwd=repo_top,
            timeout=30,
        )
        print(proc.stdout.strip() or "No issues.")
        return 0

    if args.issue_action == "comment":
        issue_num = _normalize_issue_num(args.issue)
        if not issue_num:
            raise HerdError("--issue is required.", code=2)
        cmd = ["gh", "issue", "comment", issue_num]
        if args.body_file:
            cmd.extend(["--body", _read_sanitized_body_file(args.body_file, repo_top)])
        elif args.body:
            cmd.extend(["--body", sanitize_herd_doc_text(args.body, repo_top)])
        else:
            raise HerdError("Provide --body or --body-file.", code=2)
        proc = run_cmd(cmd, cwd=repo_top, timeout=60)
        if proc.stdout.strip():
            print(proc.stdout.strip())
        return 0

    if args.issue_action == "close":
        issue_num = _normalize_issue_num(args.issue)
        if not issue_num:
            raise HerdError("--issue is required.", code=2)
        cmd = ["gh", "issue", "close", issue_num]
        if getattr(args, "comment", None):
            cmd.extend(["--comment", sanitize_herd_doc_text(args.comment, repo_top)])
        proc = run_cmd(cmd, cwd=repo_top, timeout=60)
        if proc.stdout.strip():
            print(proc.stdout.strip())
        return 0

    raise HerdError(f"Unknown issue action: {args.issue_action}", code=2)


def next_seq_file(directory: Path, prefix: str) -> tuple[str, Path]:
    directory.mkdir(parents=True, exist_ok=True)
    max_num = 0
    pat = re.compile(rf"^{re.escape(prefix)}-(\d+)\.md$")
    for p in directory.iterdir():
        m = pat.match(p.name)
        if m:
            max_num = max(max_num, int(m.group(1)))
    num = max_num + 1
    code = f"{prefix}-{num:03d}"
    return code, directory / f"{code}.md"


def git_info_safe(cwd: Path, base: str | None) -> dict[str, str]:
    def git(cmd: list[str]) -> str:
        p = run_cmd(["git", "-C", str(cwd), *cmd], check=False)
        return p.stdout.strip() if p.returncode == 0 else ""

    if git(["rev-parse", "--is-inside-work-tree"]) != "true":
        return {"is_git": "false", "branch": "-", "head": "-", "status": "(not a git repository)", "diff_stat": ""}

    branch = git(["rev-parse", "--abbrev-ref", "HEAD"]) or "HEAD"
    head = git(["rev-parse", "--short", "HEAD"]) or "unborn"
    status = git(["status", "--short"]) or "(clean working tree)"
    if base:
        diff_stat = git(["diff", "--stat", f"{base}...HEAD"]) or git(["diff", "--stat", base])
    else:
        diff_stat = git(["diff", "--stat"]) or git(["diff", "--cached", "--stat"]) or "(no unstaged/staged diff vs HEAD)"
    return {"is_git": "true", "branch": branch, "head": head, "status": status, "diff_stat": diff_stat}
