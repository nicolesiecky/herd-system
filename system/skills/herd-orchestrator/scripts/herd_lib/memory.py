"""Studio Second-Brain integration: Obsidian Vault hubs, Global Graphify, and role-tagged Git commits."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from herd_lib.core import (
    GRAPHIFY_GLOBAL_PATH,
    OBSIDIAN_CONFIG_FILE,
    ROLE_META,
    HerdError,
    find_herd_root,
    is_home_dir,
    normalize_role,
    now_iso,
    run_cmd,
)
from herd_lib.locks_git import (
    _safe_slug,
    git_dirty_paths,
    git_is_repo,
    git_repo_top,
    infer_git_record_agent,
    latest_md_file,
    parse_locks_md,
)



def resolve_obsidian_vault(explicit_vault: str | None = None) -> Path:
    if explicit_vault:
        return Path(os.path.expanduser(explicit_vault)).resolve()
    env_vault = os.environ.get("HERD_OBSIDIAN_VAULT", "").strip()
    if env_vault:
        return Path(os.path.expanduser(env_vault)).resolve()
    if OBSIDIAN_CONFIG_FILE.is_file():
        try:
            data = json.loads(OBSIDIAN_CONFIG_FILE.read_text(encoding="utf-8"))
            vaults = list((data.get("vaults") or {}).values())
            if vaults:
                open_vaults = [v for v in vaults if v.get("open") and v.get("path")]
                chosen = max(open_vaults or vaults, key=lambda v: int(v.get("ts") or 0))
                if chosen.get("path"):
                    return Path(chosen["path"]).resolve()
        except Exception:
            pass
    return (Path.home() / "Documents" / "Obsidian Vault").resolve()


def sanitize_project_name(raw_name: str) -> str:
    return _safe_slug(raw_name, "project")


def resolve_project_root(cwd: Path) -> Path:
    resolved = cwd.resolve()
    if is_home_dir(resolved):
        raise HerdError("Refusing memory/graph operation directly on $HOME.", code=2)
    if not resolved.is_dir():
        raise HerdError(f"Directory does not exist: {resolved}", code=2)
    top_proc = run_cmd(["git", "-C", str(resolved), "rev-parse", "--show-toplevel"], check=False)
    if top_proc.returncode == 0 and top_proc.stdout.strip():
        top = Path(top_proc.stdout.strip()).resolve()
        if not is_home_dir(top):
            return top
    return resolved


def graphify_binary() -> str:
    graphify_bin = shutil.which("graphify") or str(Path.home() / ".local" / "bin" / "graphify")
    if not Path(graphify_bin).exists():
        raise HerdError("graphify CLI not found. Install with: uv tool install graphifyy", code=1)
    return graphify_bin


def parse_frontmatter(text: str) -> dict[str, str]:
    if not text.startswith("---"):
        return {}
    lines = text.splitlines()
    if len(lines) < 3 or lines[0].strip() != "---":
        return {}
    props: dict[str, str] = {}
    for line in lines[1:]:
        if line.strip() == "---":
            break
        if ":" not in line or line.startswith((" ", "\t", "-")):
            continue
        k, v = line.split(":", 1)
        val = v.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
            if val[0] == '"':
                try:
                    val = json.loads(val)
                except Exception:
                    val = val[1:-1]
            else:
                val = val[1:-1]
        props[k.strip()] = val
    return props


def yaml_scalar(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(str(value), ensure_ascii=False)


def replace_marked_block(text: str, marker: str, body: str) -> str:
    start_tag = f"<!-- HERD:{marker}:START -->"
    end_tag = f"<!-- HERD:{marker}:END -->"
    replacement = f"{start_tag}\n{body.rstrip()}\n{end_tag}"
    pattern = re.compile(rf"{re.escape(start_tag)}.*?{re.escape(end_tag)}", re.DOTALL)
    if pattern.search(text):
        return pattern.sub(lambda _: replacement, text, count=1)
    manual_tag = "<!-- HERD:MANUAL:START -->"
    if manual_tag in text:
        head, tail = text.split(manual_tag, 1)
        return f"{head.rstrip()}\n\n{replacement}\n\n{manual_tag}{tail}"
    return f"{text.rstrip()}\n\n{replacement}\n"


def read_meaningful_lines(path: Path, max_lines: int = 8) -> list[str]:
    if not path.is_file():
        return []
    out: list[str] = []
    in_fm = False
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    for idx, raw in enumerate(lines):
        s = raw.strip()
        if idx == 0 and s == "---":
            in_fm = True
            continue
        if in_fm:
            if s == "---":
                in_fm = False
            continue
        if not s or s.startswith("<!--") or s.endswith("-->"):
            continue
        if set(s) <= {"-", "|", ":", " "}:
            continue
        if s.startswith("_Write ") or s.startswith("<") and s.endswith(">"):
            continue
        out.append(s[:180])
        if len(out) >= max_lines:
            break
    return out


def run_graphify_obsidian(
    src_dir: Path,
    *,
    vault_dir: Path,
    proj_name: str,
    with_html: bool = False,
    register_global: bool = True,
) -> dict[str, Any]:
    gbin = graphify_binary()
    dest_dir = vault_dir / "99 - Code Graphs" / proj_name
    dest_dir.mkdir(parents=True, exist_ok=True)
    meta_file = dest_dir / ".herd-graph-meta.json"

    with tempfile.TemporaryDirectory(prefix="herd-graphify-") as tmp_str:
        tmp_out = Path(tmp_str)
        ext_proc = run_cmd(
            [
                gbin,
                "extract",
                str(src_dir),
                "--code-only",
                "--exclude",
                "*.d.ts",
                "--exclude",
                "*.min.js",
                "--exclude",
                "*.map",
                "--out",
                str(tmp_out),
                "--force",
            ],
            check=False,
            timeout=300,
        )
        out_root = tmp_out / "graphify-out"
        graph_json = out_root / "graph.json"
        if not graph_json.is_file():
            detail = (ext_proc.stderr or ext_proc.stdout or "").strip()
            if ext_proc.returncode == 0 or "no code" in detail.lower() or "0 files" in detail.lower():
                info = {
                    "nodes": 0,
                    "edges": 0,
                    "note_count": 0,
                    "global_added": False,
                    "empty": True,
                    "dest_dir": str(dest_dir),
                    "synced_at": dt.date.today().isoformat(),
                }
                meta_file.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
                return info
            raise HerdError(f"graphify extract failed for {src_dir}: {detail or f'exit {ext_proc.returncode}'}", code=1)

        try:
            gdata = json.loads(graph_json.read_text(encoding="utf-8"))
        except Exception as exc:
            raise HerdError(f"Failed parsing {graph_json}: {exc}", code=1) from exc
        nodes_count = len(gdata.get("nodes") or [])
        edges_count = len(gdata.get("links") or gdata.get("edges") or [])

        cluster_cmd = [gbin, "cluster-only", str(tmp_out), "--no-label"]
        if not with_html:
            cluster_cmd.append("--no-viz")
        run_cmd(cluster_cmd, check=False, timeout=120)

        # Stage obsidian/graph export inside tmp_out first so failed exports never wipe dest_dir.
        stage_dir = tmp_out / "obsidian-stage"
        stage_dir.mkdir(parents=True, exist_ok=True)
        run_cmd(
            [gbin, "export", "obsidian", "--graph", str(graph_json), "--dir", str(stage_dir)],
            timeout=120,
        )
        nested_obsidian = stage_dir / ".obsidian"
        if nested_obsidian.exists():
            shutil.rmtree(nested_obsidian)
        if not any(stage_dir.glob("*.md")):
            raise HerdError(f"graphify export obsidian produced zero notes for {proj_name}.", code=1)

        report_src = out_root / "GRAPH_REPORT.md"
        if report_src.is_file():
            shutil.copy2(report_src, stage_dir / "GRAPH_REPORT.md")
        if with_html:
            html_src = out_root / "graph.html"
            if not html_src.is_file():
                run_cmd([gbin, "export", "html", "--graph", str(graph_json)], check=False, timeout=120)
            if html_src.is_file():
                shutil.copy2(html_src, stage_dir / "graph.html")

        for stale in list(dest_dir.glob("*.md")) + list(dest_dir.glob("*.canvas")):
            if stale.is_file():
                stale.unlink()
        stale_html = dest_dir / "graph.html"
        if stale_html.is_file():
            stale_html.unlink()
        for staged in stage_dir.iterdir():
            target_path = dest_dir / staged.name
            if target_path.is_dir():
                shutil.rmtree(target_path)
            elif target_path.exists():
                target_path.unlink()
            shutil.move(str(staged), str(target_path))

        global_added = False
        if register_global and nodes_count > 0:
            g_proc = run_cmd([gbin, "global", "add", str(graph_json), "--as", proj_name], check=False, timeout=120)
            global_added = g_proc.returncode == 0
            if not global_added:
                detail = (g_proc.stderr or g_proc.stdout or "").strip()
                print(f"Warning: graphify global add failed for '{proj_name}': {detail}", file=sys.stderr)

    note_count = sum(1 for p in dest_dir.glob("*.md"))
    info = {
        "nodes": nodes_count,
        "edges": edges_count,
        "note_count": note_count,
        "global_added": global_added,
        "empty": False,
        "dest_dir": str(dest_dir),
        "synced_at": dt.date.today().isoformat(),
    }
    meta_file.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    return info


def extract_god_nodes(report_path: Path, max_items: int = 6) -> list[str]:
    if not report_path.is_file():
        return []
    lines = report_path.read_text(encoding="utf-8", errors="replace").splitlines()
    items: list[str] = []
    capture = False
    for raw in lines:
        s = raw.strip()
        if s.lower().startswith("## god nodes") or s.lower().startswith("### god nodes"):
            capture = True
            continue
        if capture and s.startswith("## "):
            break
        if capture and (s.startswith("- ") or s.startswith("* ") or re.match(r"^\d+\.\s+", s)):
            items.append(s)
            if len(items) >= max_items:
                break
    return items


def collect_project_context(proj_root: Path, vault_dir: Path, proj_name: str, graph_info: dict[str, Any] | None = None) -> dict[str, Any]:
    """Collect read-only repository, Git, .herd/, and cached Graphify metadata."""
    is_git = git_is_repo(proj_root)
    branch = "-"
    dirty_count = 0
    remote_url = ""
    commits: list[dict[str, str]] = []
    last_role = "-"
    last_verdict = "-"

    if is_git:
        b_proc = run_cmd(["git", "-C", str(proj_root), "rev-parse", "--abbrev-ref", "HEAD"], check=False)
        if b_proc.returncode == 0 and b_proc.stdout.strip():
            branch = b_proc.stdout.strip()
        s_proc = run_cmd(["git", "-C", str(proj_root), "status", "--porcelain"], check=False)
        if s_proc.returncode == 0:
            dirty_count = len([ln for ln in s_proc.stdout.splitlines() if ln.strip()])
        r_proc = run_cmd(["git", "-C", str(proj_root), "remote", "get-url", "origin"], check=False)
        if r_proc.returncode == 0:
            remote_url = r_proc.stdout.strip()
        log_proc = run_cmd(
            [
                "git",
                "-C",
                str(proj_root),
                "log",
                "-n5",
                "--date=short",
                "--format=%h\t%ad\t%s\t%(trailers:key=Herd-Role,valueonly,separator=/)\t%(trailers:key=Herd-Verdict,valueonly,separator=/)",
            ],
            check=False,
        )
        if log_proc.returncode == 0 and log_proc.stdout.strip():
            for line in log_proc.stdout.splitlines():
                parts = line.split("\t")
                sha = parts[0] if len(parts) > 0 else "-"
                date = parts[1] if len(parts) > 1 else "-"
                subj = parts[2] if len(parts) > 2 else ""
                role = (parts[3] if len(parts) > 3 else "").strip() or "-"
                verdict = (parts[4] if len(parts) > 4 else "").strip() or "-"
                commits.append({"sha": sha, "date": date, "subject": subj, "role": role, "verdict": verdict})
                if last_role == "-" and role != "-":
                    last_role = role
                if last_verdict == "-" and verdict != "-":
                    last_verdict = verdict

    herd_dir = proj_root / ".herd"
    has_herd = herd_dir.is_dir()
    brief_lines = read_meaningful_lines(herd_dir / "BRIEF.md", 6) if has_herd else []
    plan_lines = read_meaningful_lines(herd_dir / "PLAN.md", 8) if has_herd else []
    state_lines = read_meaningful_lines(herd_dir / "STATE.md", 6) if has_herd else []
    memory_lines = read_meaningful_lines(herd_dir / "MEMORY.md", 8) if has_herd else []
    intake_lines = read_meaningful_lines(herd_dir / "INTAKE.md", 8) if has_herd else []
    latest_rev = latest_md_file(herd_dir / "reviews", "REV-*.md") if has_herd else None
    latest_arch = latest_md_file(herd_dir / "arch", "*.md") if has_herd else None

    pkg_summary = ""
    pkg_json = proj_root / "package.json"
    if pkg_json.is_file():
        try:
            pdata = json.loads(pkg_json.read_text(encoding="utf-8", errors="replace"))
            deps = sorted(list((pdata.get("dependencies") or {}).keys())[:6])
            desc = pdata.get("description") or ""
            pkg_summary = f"Node/JS `{pdata.get('name', proj_name)}`" + (f" — {desc}" if desc else "")
            if deps:
                pkg_summary += f" (deps: {', '.join(deps)})"
        except Exception:
            pkg_summary = "Node/JS (`package.json`)"
    elif (proj_root / "pyproject.toml").is_file():
        pkg_summary = "Python (`pyproject.toml`)"
    elif (proj_root / "Cargo.toml").is_file():
        pkg_summary = "Rust (`Cargo.toml`)"

    readme_lines = read_meaningful_lines(proj_root / "README.md", 6)
    design_doc = proj_root / "DESIGN.md"
    product_doc = proj_root / "PRODUCT.md"

    graph_dir = vault_dir / "99 - Code Graphs" / proj_name
    meta_file = graph_dir / ".herd-graph-meta.json"
    if graph_info is None and meta_file.is_file():
        try:
            graph_info = json.loads(meta_file.read_text(encoding="utf-8"))
        except Exception:
            graph_info = None
    graph_info = graph_info or {}

    return {
        "proj_name": proj_name,
        "repo_path": str(proj_root),
        "is_git": is_git,
        "branch": branch,
        "dirty_count": dirty_count,
        "remote_url": remote_url,
        "commits": commits,
        "last_role": last_role,
        "last_verdict": last_verdict,
        "has_herd": has_herd,
        "status": "active" if (has_herd or dirty_count > 0) else "indexed",
        "brief_lines": brief_lines,
        "plan_lines": plan_lines,
        "state_lines": state_lines,
        "memory_lines": memory_lines,
        "intake_lines": intake_lines,
        "latest_rev": latest_rev,
        "latest_arch": latest_arch,
        "pkg_summary": pkg_summary,
        "readme_lines": readme_lines,
        "has_design_doc": design_doc.is_file(),
        "has_product_doc": product_doc.is_file(),
        "graph_nodes": int(graph_info.get("nodes") or 0),
        "graph_edges": int(graph_info.get("edges") or 0),
        "graph_note_count": int(graph_info.get("note_count") or 0),
        "has_graph_report": (graph_dir / "GRAPH_REPORT.md").is_file(),
        "has_graph_canvas": (graph_dir / "graph.canvas").is_file(),
        "god_nodes": extract_god_nodes(graph_dir / "GRAPH_REPORT.md"),
        "updated": dt.date.today().isoformat(),
    }


def render_project_hub(ctx: dict[str, Any], existing_text: str | None) -> str:
    proj = ctx["proj_name"]
    fm = "\n".join(
        [
            "---",
            f"title: {yaml_scalar(proj)}",
            'type: "project"',
            f"project: {yaml_scalar(proj)}",
            f"status: {yaml_scalar(ctx['status'])}",
            f"repo_path: {yaml_scalar(ctx['repo_path'])}",
            f"git_branch: {yaml_scalar(ctx['branch'])}",
            f"last_role: {yaml_scalar(ctx['last_role'])}",
            f"last_verdict: {yaml_scalar(ctx['last_verdict'])}",
            f"graph_nodes: {ctx['graph_nodes']}",
            f"graph_edges: {ctx['graph_edges']}",
            f"updated: {yaml_scalar(ctx['updated'])}",
            "tags:",
            "  - project",
            "  - herd",
            "---",
        ]
    )

    links = ["[[00 - Studio HQ|Studio HQ]]", "[[Projects.base|Projects Base]]"]
    if ctx["has_graph_report"]:
        links.append(f"[[99 - Code Graphs/{proj}/GRAPH_REPORT|Code Graph Report]]")
    if ctx["has_graph_canvas"]:
        links.append(f"[[99 - Code Graphs/{proj}/graph.canvas|Code Graph Canvas]]")

    sync_lines = [
        f"- **Navigation**: {' · '.join(links)}",
        f"- **Repository**: `{ctx['repo_path']}` (branch: `{ctx['branch']}`, dirty: `{ctx['dirty_count']}`)",
    ]
    if ctx["remote_url"]:
        sync_lines.append(f"- **Remote**: `{ctx['remote_url']}`")
    if ctx["pkg_summary"]:
        sync_lines.append(f"- **Stack**: {ctx['pkg_summary']}")
    if ctx["has_design_doc"] or ctx["has_product_doc"]:
        docs = [d for d, ok in (("PRODUCT.md", ctx["has_product_doc"]), ("DESIGN.md", ctx["has_design_doc"])) if ok]
        sync_lines.append(f"- **Spec Docs**: {', '.join(f'`{d}`' for d in docs)}")
    sync_lines.append(
        f"- **Herd State**: `.herd/`={'present' if ctx['has_herd'] else 'not initialized'} · "
        f"last role: `{ctx['last_role']}` · last verdict: `{ctx['last_verdict']}`"
    )
    sync_lines.append(
        f"- **Knowledge Graph**: `{ctx['graph_nodes']}` nodes · `{ctx['graph_edges']}` edges "
        f"({ctx['graph_note_count']} exported notes)"
    )

    if ctx["commits"]:
        sync_lines.extend(["", "### Recent Git / Herd History", "", "| SHA | Date | Role | Verdict | Summary |", "|---|---|---|---|---|"])
        for c in ctx["commits"]:
            subj = c["subject"].replace("|", "\\|")
            sync_lines.append(f"| `{c['sha']}` | {c['date']} | `{c['role']}` | `{c['verdict']}` | {subj} |")

    if ctx["latest_rev"] is not None:
        rev_excerpt = read_meaningful_lines(ctx["latest_rev"], 6)
        sync_lines.extend(["", f"### Latest Panel 4 Review (`{ctx['latest_rev'].name}`)", ""])
        sync_lines.extend(f"> {ln}" for ln in rev_excerpt)

    if ctx["latest_arch"] is not None:
        arch_excerpt = read_meaningful_lines(ctx["latest_arch"], 5)
        sync_lines.extend(["", f"### Latest Panel 2 Architect Note (`{ctx['latest_arch'].name}`)", ""])
        sync_lines.extend(f"- {ln}" for ln in arch_excerpt)

    if ctx["brief_lines"] or ctx["plan_lines"] or ctx["memory_lines"] or ctx["intake_lines"]:
        sync_lines.extend(["", "### Synchronized `.herd/` Highlights", ""])
        for label, group in (
            ("Brief", ctx["brief_lines"]),
            ("Plan", ctx["plan_lines"]),
            ("Memory", ctx["memory_lines"]),
            ("Intake", ctx["intake_lines"]),
        ):
            if group:
                sync_lines.append(f"- **{label}**:")
                sync_lines.extend(f"  - {ln}" for ln in group[:4])
    elif ctx["readme_lines"]:
        sync_lines.extend(["", "### README Overview", ""])
        sync_lines.extend(f"- {ln}" for ln in ctx["readme_lines"][:5])

    if ctx["god_nodes"]:
        sync_lines.extend(["", "### Architectural Hubs (Graphify God Nodes)", ""])
        sync_lines.extend(ctx["god_nodes"])

    sync_block = f"<!-- HERD:SYNC:START -->\n" + "\n".join(sync_lines).rstrip() + "\n<!-- HERD:SYNC:END -->"

    manual_block = (
        "<!-- HERD:MANUAL:START -->\n"
        "## Manual Notes & Context\n\n"
        "_Write custom product thoughts, links, and design notes below this marker; "
        "`herd-ctl memory sync` preserves everything here._\n"
        "<!-- HERD:MANUAL:END -->"
    )
    if existing_text and "<!-- HERD:MANUAL:START -->" in existing_text:
        manual_block = "<!-- HERD:MANUAL:START -->" + existing_text.split("<!-- HERD:MANUAL:START -->", 1)[1].rstrip()

    return f"{fm}\n\n# {proj}\n\n## Synchronized Herd State\n\n{sync_block}\n\n{manual_block}\n"


def refresh_studio_hq(vault_dir: Path) -> None:
    hq_path = vault_dir / "00 - Studio HQ.md"
    if not hq_path.is_file():
        return
    projects_dir = vault_dir / "02 - Projects"
    rows: list[dict[str, str]] = []
    if projects_dir.is_dir():
        for hub in sorted(projects_dir.glob("*/*.md")):
            if hub.stem != hub.parent.name:
                continue
            props = parse_frontmatter(hub.read_text(encoding="utf-8", errors="replace"))
            if props.get("type") != "project":
                continue
            name = props.get("project") or hub.stem
            rows.append(
                {
                    "name": name,
                    "status": props.get("status") or "-",
                    "branch": props.get("git_branch") or "-",
                    "role": props.get("last_role") or "-",
                    "verdict": props.get("last_verdict") or "-",
                    "nodes": props.get("graph_nodes") or "0",
                    "edges": props.get("graph_edges") or "0",
                    "updated": props.get("updated") or "-",
                }
            )
    if not rows:
        body = "_No synchronized Herd projects yet. Run `herd-ctl memory sync --cwd \"<repo>\" --with-graph` to populate._"
    else:
        rows.sort(key=lambda r: (r["updated"], r["name"]), reverse=True)
        lines = [
            "| Project | Status | Branch | Last Role | Verdict | Nodes | Edges | Updated |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for r in rows:
            n = r["name"]
            link = f"[[02 - Projects/{n}/{n}\\|{n}]]"
            lines.append(
                f"| {link} | `{r['status']}` | `{r['branch']}` | `{r['role']}` | `{r['verdict']}` | {r['nodes']} | {r['edges']} | {r['updated']} |"
            )
        body = "\n".join(lines)
    updated_hq = replace_marked_block(hq_path.read_text(encoding="utf-8"), "PROJECTS", body)
    hq_path.write_text(updated_hq, encoding="utf-8")


def memory_sync_project(
    cwd: Path,
    *,
    vault_dir: Path | None = None,
    name: str | None = None,
    with_graph: bool = False,
    with_html: bool = False,
    register_global: bool = True,
    quiet: bool = False,
) -> dict[str, Any]:
    resolved_vault = (vault_dir or resolve_obsidian_vault()).resolve()
    proj_root = resolve_project_root(cwd)
    if proj_root == resolved_vault or resolved_vault in proj_root.parents:
        raise HerdError("Refusing to index the Obsidian Vault directory itself as a Herd project.", code=2)

    proj_name = sanitize_project_name(name or proj_root.name)
    graph_info: dict[str, Any] | None = None
    if with_graph:
        graph_info = run_graphify_obsidian(
            proj_root,
            vault_dir=resolved_vault,
            proj_name=proj_name,
            with_html=with_html,
            register_global=register_global,
        )

    ctx = collect_project_context(proj_root, resolved_vault, proj_name, graph_info=graph_info)
    hub_dir = resolved_vault / "02 - Projects" / proj_name
    hub_dir.mkdir(parents=True, exist_ok=True)
    hub_path = hub_dir / f"{proj_name}.md"
    existing = hub_path.read_text(encoding="utf-8", errors="replace") if hub_path.is_file() else None
    hub_path.write_text(render_project_hub(ctx, existing), encoding="utf-8")
    refresh_studio_hq(resolved_vault)

    result = {
        "project": proj_name,
        "repo_path": str(proj_root),
        "vault_dir": str(resolved_vault),
        "hub_path": str(hub_path),
        "graph_nodes": ctx["graph_nodes"],
        "graph_edges": ctx["graph_edges"],
        "graph_note_count": ctx["graph_note_count"],
        "global_added": bool((graph_info or {}).get("global_added")),
    }
    if not quiet:
        print(
            f"Synced '{proj_name}' -> {hub_path} "
            f"(branch: {ctx['branch']}, graph: {ctx['graph_nodes']} nodes / {ctx['graph_edges']} edges)"
        )
    return result


def parse_graphify_global_list() -> list[str]:
    gbin = shutil.which("graphify") or str(Path.home() / ".local" / "bin" / "graphify")
    if not Path(gbin).exists() or not GRAPHIFY_GLOBAL_PATH.is_file():
        return []
    proc = run_cmd([gbin, "global", "list"], check=False, timeout=15)
    if proc.returncode != 0:
        return []
    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    return lines


def cmd_graph_obsidian(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    vault_dir = resolve_obsidian_vault(args.vault)
    res = memory_sync_project(
        cwd,
        vault_dir=vault_dir,
        name=args.name,
        with_graph=True,
        with_html=args.html,
        register_global=not getattr(args, "no_global", False),
        quiet=True,
    )
    graph_dest = vault_dir / "99 - Code Graphs" / res["project"]
    print(
        f"Exported Obsidian knowledge graph for '{res['project']}' -> {graph_dest} "
        f"({res['graph_note_count']} markdown notes, {res['graph_nodes']} nodes, global={res['global_added']})"
    )
    print(f"Updated project hub -> {res['hub_path']}")
    return 0


def cmd_memory_status(args: argparse.Namespace) -> int:
    vault_dir = resolve_obsidian_vault(args.vault)
    projects_dir = vault_dir / "02 - Projects"
    graphs_dir = vault_dir / "99 - Code Graphs"
    playbooks_dir = vault_dir / "03 - Playbooks & Lessons"

    hubs = sorted(p for p in projects_dir.glob("*/*.md") if p.stem == p.parent.name) if projects_dir.is_dir() else []
    graphs = sorted(d for d in graphs_dir.iterdir() if d.is_dir()) if graphs_dir.is_dir() else []
    learned_entries = sorted((playbooks_dir / "Entries").glob("*.md")) if (playbooks_dir / "Entries").is_dir() else []

    vault_git = {"initialized": (vault_dir / ".git").exists(), "branch": "-", "commits": 0, "dirty": 0}
    if vault_git["initialized"]:
        br = run_cmd(["git", "-C", str(vault_dir), "rev-parse", "--abbrev-ref", "HEAD"], check=False)
        if br.returncode == 0:
            vault_git["branch"] = br.stdout.strip() or "-"
        cnt = run_cmd(["git", "-C", str(vault_dir), "rev-list", "--count", "HEAD"], check=False)
        if cnt.returncode == 0 and cnt.stdout.strip().isdigit():
            vault_git["commits"] = int(cnt.stdout.strip())
        st = run_cmd(["git", "-C", str(vault_dir), "status", "--porcelain"], check=False)
        if st.returncode == 0:
            vault_git["dirty"] = len([ln for ln in st.stdout.splitlines() if ln.strip()])

    global_list_lines = parse_graphify_global_list()
    cbm_bin = shutil.which("codebase-memory-mcp") or str(Path.home() / ".local" / "bin" / "codebase-memory-mcp")

    payload = {
        "vault_dir": str(vault_dir),
        "vault_exists": vault_dir.is_dir(),
        "vault_git": vault_git,
        "projects": [h.stem for h in hubs],
        "code_graphs": [g.name for g in graphs],
        "learned_entries": len(learned_entries),
        "global_graph_path": str(GRAPHIFY_GLOBAL_PATH),
        "global_graph_exists": GRAPHIFY_GLOBAL_PATH.is_file(),
        "global_graph_list": global_list_lines,
        "codebase_memory_mcp": str(cbm_bin) if Path(cbm_bin).exists() else None,
    }
    if args.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0

    print(f"Obsidian Vault:       {vault_dir} ({'exists' if payload['vault_exists'] else 'missing'})")
    print(
        f"Vault Git:            branch={vault_git['branch']}, commits={vault_git['commits']}, "
        f"dirty={vault_git['dirty']}"
    )
    print(f"Indexed Projects ({len(hubs)}): {', '.join(payload['projects']) or '-'}")
    print(f"Code Graphs ({len(graphs)}):      {', '.join(payload['code_graphs']) or '-'}")
    print(f"Learned Entries:      {len(learned_entries)}")
    print(f"Global Graphify:      {GRAPHIFY_GLOBAL_PATH} ({'ready' if GRAPHIFY_GLOBAL_PATH.is_file() else 'not initialized'})")
    for line in global_list_lines[:15]:
        print(f"  {line}")
    print(f"codebase-memory-mcp:  {payload['codebase_memory_mcp'] or 'not found'}")
    return 0


def cmd_memory_recall(args: argparse.Namespace) -> int:
    vault_dir = resolve_obsidian_vault(args.vault)
    query = args.query.strip()
    if not query:
        raise HerdError("Query string must not be empty.", code=2)

    terms = re.findall(r"[^\W_]{2,}", query.lower()) or [query.lower()]
    proj_filter = sanitize_project_name(args.project) if args.project else None

    search_roots: list[Path] = [
        vault_dir / "00 - Studio HQ.md",
        vault_dir / "01 - Identity & Brand",
        vault_dir / "03 - Playbooks & Lessons",
    ]
    if proj_filter:
        search_roots.append(vault_dir / "02 - Projects" / proj_filter)
        search_roots.append(vault_dir / "99 - Code Graphs" / proj_filter / "GRAPH_REPORT.md")
    else:
        search_roots.append(vault_dir / "02 - Projects")
        search_roots.extend(sorted((vault_dir / "99 - Code Graphs").glob("*/GRAPH_REPORT.md")) if (vault_dir / "99 - Code Graphs").is_dir() else [])

    cwd_path = Path(args.cwd).resolve()
    if not is_home_dir(cwd_path) and (cwd_path / ".herd").is_dir():
        for fname in ("MEMORY.md", "INTAKE.md", "PLAN.md", "BRIEF.md"):
            search_roots.append(cwd_path / ".herd" / fname)

    candidates: list[Path] = []
    seen_paths: set[Path] = set()
    for root in search_roots:
        if root.is_file():
            if root not in seen_paths:
                candidates.append(root)
                seen_paths.add(root)
        elif root.is_dir():
            for md in sorted(root.rglob("*.md")):
                if md not in seen_paths:
                    candidates.append(md)
                    seen_paths.add(md)

    hits: list[dict[str, Any]] = []
    q_lower = query.lower()
    for path in candidates:
        text = path.read_text(encoding="utf-8", errors="replace")
        low = text.lower()
        score = 5 if q_lower in low else 0
        matched_terms = [t for t in terms if t in low]
        score += len(matched_terms) * 2
        if any(t in path.name.lower() for t in terms):
            score += 3
        if score == 0:
            continue
        snippets: list[str] = []
        for idx, line in enumerate(text.splitlines(), 1):
            ll = line.lower()
            if q_lower in ll or any(t in ll for t in terms):
                snippets.append(f"L{idx}: {line.strip()[:180]}")
                if len(snippets) >= 3:
                    break
        hits.append({"path": str(path), "score": score, "snippets": snippets})

    hits.sort(key=lambda h: (-h["score"], h["path"]))
    hits = hits[: args.limit]

    graph_answer = ""
    graph_status = "skipped"
    if not args.no_graph:
        if not GRAPHIFY_GLOBAL_PATH.is_file():
            graph_status = "global-graph-missing"
        else:
            gbin = graphify_binary()
            safe_query = query.lstrip("-").strip()
            if not safe_query:
                graph_status = "no-match"
                graph_answer = ""
            else:
                proc = run_cmd(
                    [gbin, "query", safe_query, "--graph", str(GRAPHIFY_GLOBAL_PATH), "--budget", str(args.budget)],
                    check=False,
                    timeout=60,
                )
                graph_answer = (proc.stdout or proc.stderr or "").strip()
                if proc.returncode == 0:
                    graph_status = "hit"
                elif proc.returncode == 3:
                    graph_status = "ambiguous"
                elif proc.returncode == 4:
                    graph_status = "no-match"
                else:
                    graph_status = f"exit-{proc.returncode}"

    if args.json:
        print(
            json.dumps(
                {
                    "query": query,
                    "vault_hits": hits,
                    "global_graph": {"status": graph_status, "output": graph_answer},
                },
                indent=2,
                ensure_ascii=False,
            )
        )
        return 0

    print(f"=== Studio Memory Recall: {query!r} ===")
    if not hits:
        print("Vault Notes: no direct matches.")
    else:
        print(f"Vault Notes (top {len(hits)}):")
        for h in hits:
            print(f"- {h['path']} (score={h['score']})")
            for sn in h["snippets"]:
                print(f"    {sn}")
    print("")
    print(f"=== Global Graphify ({graph_status}) ===")
    if graph_answer:
        print(graph_answer)
    else:
        print("(no output)")
    return 0


def cmd_memory_learn(args: argparse.Namespace) -> int:
    vault_dir = resolve_obsidian_vault(args.vault)
    kind = args.kind.lower()
    title = args.title.strip()
    body = args.body.strip()
    if not title or not body:
        raise HerdError("Both --title and --body are required.", code=2)

    proj_name = sanitize_project_name(args.project) if args.project else ""
    tags = [t.strip().lstrip("#") for t in (args.tags or "").split(",") if t.strip()]
    today = dt.date.today().isoformat()

    if kind == "intake":
        if proj_name:
            target = vault_dir / "02 - Projects" / proj_name / "Intake Notes.md"
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.is_file():
                target.write_text(
                    "\n".join(
                        [
                            "---",
                            f"title: {yaml_scalar(f'{proj_name} — Intake Notes')}",
                            'type: "intake"',
                            f"project: {yaml_scalar(proj_name)}",
                            f"created: {yaml_scalar(today)}",
                            "tags:",
                            "  - intake",
                            "  - real-data",
                            "---",
                            "",
                            f"# Intake Notes — {proj_name}",
                            "",
                        ]
                    ),
                    encoding="utf-8",
                )
        else:
            target = vault_dir / "01 - Identity & Brand" / "Studio Profile.md"
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.is_file():
                target.write_text("# Studio Profile\n\n", encoding="utf-8")

        block = f"\n### {today} — {title}\n"
        if tags:
            block += f"_Tags: {', '.join(f'`{t}`' for t in tags)}_\n\n"
        block += f"{body}\n"
        target.write_text(target.read_text(encoding="utf-8").rstrip() + "\n" + block, encoding="utf-8")
        print(f"Recorded intake knowledge -> {target}")
        return 0

    kind_cfg = {
        "lesson": ("Cross-Project Lessons.md", "LESSONS", "lessons"),
        "adr": ("Architecture Decisions.md", "ADRS", "architecture"),
        "security": ("Security Patterns.md", "SECURITY", "security"),
    }
    playbook_name, marker, category = kind_cfg[kind]
    slug = sanitize_project_name(title.lower())[:64]
    entries_dir = vault_dir / "03 - Playbooks & Lessons" / "Entries"
    entries_dir.mkdir(parents=True, exist_ok=True)
    entry_path = entries_dir / f"{today}-{slug}.md"
    suffix = 2
    while entry_path.exists():
        entry_path = entries_dir / f"{today}-{slug}-{suffix}.md"
        suffix += 1

    all_tags = list(dict.fromkeys([kind, category, *tags]))
    fm_lines = [
        "---",
        f"title: {yaml_scalar(title)}",
        f"type: {yaml_scalar(kind)}",
        f"category: {yaml_scalar(category)}",
        f"project: {yaml_scalar(proj_name)}",
        f"created: {yaml_scalar(today)}",
        "tags:",
        *(f"  - {yaml_scalar(t)}" for t in all_tags),
        "---",
        "",
        f"# {title}",
        "",
    ]
    if proj_name:
        fm_lines.append(f"- **Project**: [[02 - Projects/{proj_name}/{proj_name}|{proj_name}]]")
    fm_lines.extend([f"- **Recorded**: {today}", "", body, ""])
    entry_path.write_text("\n".join(fm_lines), encoding="utf-8")

    playbook_path = vault_dir / "03 - Playbooks & Lessons" / playbook_name
    playbook_path.parent.mkdir(parents=True, exist_ok=True)
    if not playbook_path.is_file():
        playbook_path.write_text(
            f"# {playbook_path.stem}\n\n<!-- HERD:{marker}:START -->\n<!-- HERD:{marker}:END -->\n",
            encoding="utf-8",
        )
    pb_text = playbook_path.read_text(encoding="utf-8")
    start_tag = f"<!-- HERD:{marker}:START -->"
    end_tag = f"<!-- HERD:{marker}:END -->"
    summary_one_line = " ".join(body.splitlines()).strip()[:200]
    proj_badge = f" (`{proj_name}`)" if proj_name else ""
    bullet = f"- **{today}**{proj_badge} · [[Entries/{entry_path.stem}|{title}]] — {summary_one_line}"
    pattern = re.compile(rf"{re.escape(start_tag)}(.*?){re.escape(end_tag)}", re.DOTALL)
    m = pattern.search(pb_text)
    if m:
        existing_body = m.group(1).strip()
        new_body = f"{bullet}\n{existing_body}".strip() if existing_body else bullet
        pb_text = replace_marked_block(pb_text, marker, new_body)
    else:
        pb_text = replace_marked_block(pb_text, marker, bullet)
    playbook_path.write_text(pb_text, encoding="utf-8")

    print(f"Learned {kind} -> {entry_path}")
    print(f"Linked in -> {playbook_path}")
    return 0


def cmd_memory(args: argparse.Namespace) -> int:
    action = args.memory_action
    if action == "sync":
        memory_sync_project(
            Path(args.cwd).resolve(),
            vault_dir=resolve_obsidian_vault(args.vault),
            name=args.name,
            with_graph=args.with_graph,
            with_html=args.html,
            register_global=not args.no_global,
        )
        return 0
    if action == "status":
        return cmd_memory_status(args)
    if action == "recall":
        return cmd_memory_recall(args)
    if action == "learn":
        return cmd_memory_learn(args)
    raise HerdError(f"Unknown memory action: {action}", code=2)


def cmd_git_record(args: argparse.Namespace) -> int:
    cwd = Path(args.cwd).resolve()
    if is_home_dir(cwd):
        raise HerdError("Refusing git-record directly in $HOME.", code=2)
    repo_top = git_repo_top(cwd)
    role = normalize_role(args.role)
    agent = infer_git_record_agent(role, getattr(args, "agent", None), repo_top)

    rel_cwd = cwd.relative_to(repo_top)
    herd_rel_prefix = (".herd" if rel_cwd == Path(".") else (rel_cwd / ".herd").as_posix()).rstrip("/")

    files_to_stage: list[str] = []
    if args.files:
        for raw in args.files.split(","):
            raw = raw.strip()
            if not raw:
                continue
            p = Path(raw)
            abs_p = p.resolve() if p.is_absolute() else (cwd / p).resolve()
            try:
                repo_rel = abs_p.relative_to(repo_top).as_posix()
            except ValueError as exc:
                raise HerdError(f"Path '{raw}' is outside repository {repo_top}.", code=2) from exc
            files_to_stage.append(repo_rel)
    else:
        if role == "reviewer":
            files_to_stage = git_dirty_paths(repo_top, [f"{herd_rel_prefix}/reviews", f"{herd_rel_prefix}/MEMORY.md"])
        elif role == "architect":
            files_to_stage = git_dirty_paths(repo_top, [f"{herd_rel_prefix}/arch", f"{herd_rel_prefix}/MEMORY.md"])
        elif args.herd_only:
            files_to_stage = git_dirty_paths(
                repo_top,
                [
                    f"{herd_rel_prefix}/BRIEF.md",
                    f"{herd_rel_prefix}/PLAN.md",
                    f"{herd_rel_prefix}/STATE.md",
                    f"{herd_rel_prefix}/MEMORY.md",
                    f"{herd_rel_prefix}/tasks",
                    f"{herd_rel_prefix}/intake",
                ],
            )
        else:
            raise HerdError(
                f"Role '{role}' requires explicit --files <p1,p2,...> (or --herd-only for .herd/ metadata).",
                code=2,
            )

    if role == "reviewer":
        allowed_rev_prefix = f"{herd_rel_prefix}/reviews/"
        allowed_mem = f"{herd_rel_prefix}/MEMORY.md"
        for fpath in files_to_stage:
            if not (fpath.startswith(allowed_rev_prefix) or fpath == allowed_mem):
                raise HerdError(
                    f"Reviewer role cannot stage/commit application code or non-review files: '{fpath}'. "
                    f"Allowed only: {allowed_rev_prefix}* and {allowed_mem}.",
                    code=2,
                )

    if not files_to_stage:
        print("Nothing to commit.")
        return 0

    to_add: list[str] = []
    for fpath in files_to_stage:
        target_p = repo_top / fpath
        if target_p.exists() or target_p.is_symlink():
            to_add.append(fpath)
            continue
        in_idx = run_cmd(["git", "-C", str(repo_top), "ls-files", "--error-unmatch", "--", fpath], check=False)
        if in_idx.returncode == 0:
            to_add.append(fpath)
            continue
        staged_del = subprocess.run(
            ["git", "-C", str(repo_top), "diff", "--cached", "--name-only", "-z", "--", fpath],
            check=False,
            capture_output=True,
        )
        if staged_del.returncode == 0 and bool(staged_del.stdout.strip(b"\x00")):
            continue
        raise HerdError(f"Path '{fpath}' does not exist in working tree or git index.", code=2)

    if to_add:
        run_cmd(["git", "-C", str(repo_top), "add", "-A", "--", *to_add])
    cached_check = run_cmd(["git", "-C", str(repo_top), "diff", "--cached", "--quiet"], check=False)
    if cached_check.returncode == 0:
        print("Nothing to commit.")
        return 0

    subject = f"herd({role}): {args.summary.strip()}"
    trailers = (
        f"Herd-Role: {role}\n"
        f"Herd-Agent: {agent}\n"
        f"Herd-Task: {args.task or '-'}\n"
        f"Herd-Verdict: {args.verdict or '-'}"
    )
    run_cmd(["git", "-C", str(repo_top), "commit", "-m", subject, "-m", trailers])
    sha = run_cmd(["git", "-C", str(repo_top), "rev-parse", "--short", "HEAD"]).stdout.strip()
    print(f"Committed {sha}: {subject}")
    if not getattr(args, "no_memory_sync", False):
        try:
            memory_sync_project(repo_top, with_graph=False, quiet=True)
        except Exception as exc:
            print(f"Warning: Obsidian memory sync skipped: {exc}", file=sys.stderr)
    return 0
