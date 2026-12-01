#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const HOME = os.homedir();
const VAULT_DIR = path.join(HOME, 'Documents', 'Obsidian Vault');
const GLOBAL_GRAPH_PATH = path.join(HOME, '.graphify', 'global-graph.json');

function parseArgs() {
  const args = process.argv.slice(2);
  let outFile = path.join(REPO_ROOT, 'app', 'src', 'data', 'studio-snapshot.json');
  const idx = args.indexOf('--out');
  if (idx !== -1 && args[idx + 1]) {
    outFile = path.resolve(process.cwd(), args[idx + 1]);
  }
  const forceDemo = args.includes('--demo') || process.env.HERD_DEMO_DATA === '1';
  return { outFile, forceDemo };
}
const { outFile: OUT_FILE, forceDemo: FORCE_DEMO } = parseArgs();

function runJsonCommand(bin, args) {
  try {
    const out = execFileSync(bin, args, {
      encoding: 'utf8',
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(out);
  } catch {
    return null;
  }
}

function isInside(childPath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return {};
  const lines = text.split(/\r?\n/);
  const props = {};
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '---') break;
    if (!line.includes(':') || /^\s|-/.test(line[0] ?? '')) continue;
    const idx = line.indexOf(':');
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'")))
    ) {
      try {
        val = val.startsWith('"') ? JSON.parse(val) : val.slice(1, -1);
      } catch {
        val = val.slice(1, -1);
      }
    }
    props[key] = val;
  }
  return props;
}

function readVaultProjects(byRepo = {}) {
  const projDir = path.join(VAULT_DIR, '02 - Projects');
  if (!fs.existsSync(projDir)) return [];
  const projects = [];
  for (const entry of fs.readdirSync(projDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const hubPath = path.resolve(projDir, entry.name, `${entry.name}.md`);
    if (!isInside(hubPath, projDir) || !fs.existsSync(hubPath)) continue;
    const raw = fs.readFileSync(hubPath, 'utf8');
    const fm = parseFrontmatter(raw);
    const graphMetaPath = path.join(
      VAULT_DIR,
      '99 - Code Graphs',
      entry.name,
      '.herd-graph-meta.json'
    );
    let hasHtml = fs.existsSync(
      path.join(VAULT_DIR, '99 - Code Graphs', entry.name, 'graph.html')
    );
    let graphSyncedAt = fm.updated || '';
    if (fs.existsSync(graphMetaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(graphMetaPath, 'utf8'));
        graphSyncedAt = meta.synced_at || graphSyncedAt;
      } catch {
        // Keep frontmatter date if meta parse fails
      }
    }
    const projectName = fm.project || entry.name;
    const repoSlice = byRepo[projectName] || byRepo[entry.name];
    projects.push({
      name: projectName,
      status: fm.status || 'indexed',
      gitBranch: fm.git_branch || '-',
      lastRole: fm.last_role || '-',
      lastVerdict: fm.last_verdict || '-',
      graphNodes: repoSlice ? repoSlice.totalNodes : Number(fm.graph_nodes || 0),
      graphEdges: repoSlice ? repoSlice.totalEdges : Number(fm.graph_edges || 0),
      updated: graphSyncedAt,
      hasHtml,
    });
  }
  return projects.sort((a, b) => {
    if (a.name === 'herd-system') return -1;
    if (b.name === 'herd-system') return 1;
    return b.graphNodes - a.graphNodes;
  });
}

function stripFrontmatter(text) {
  if (!text.startsWith('---')) return text;
  const endIdx = text.indexOf('\n---', 3);
  return endIdx === -1 ? text : text.slice(endIdx + 4);
}

function normalizePlaybookLine(raw) {
  let text = raw
    .trim()
    .slice(2)
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s*[\u2014\u2013]\s*/g, ': ')
    .replace(/^\d{4}-\d{2}-\d{2}\s*\([^)]+\)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > 118) {
    const cut = text.slice(0, 118);
    const lastSpace = cut.lastIndexOf(' ');
    text = `${cut.slice(0, lastSpace > 70 ? lastSpace : 118)}...`;
  }
  return text;
}

function readPlaybooks() {
  const pbDir = path.join(VAULT_DIR, '03 - Playbooks & Lessons');
  const files = [
    { file: 'Cross-Project Lessons.md', kind: 'lesson' },
    { file: 'Architecture Decisions.md', kind: 'adr' },
    { file: 'Security Patterns.md', kind: 'security' },
  ];
  const playbooks = [];
  for (const item of files) {
    const full = path.join(pbDir, item.file);
    if (!fs.existsSync(full)) continue;
    const body = stripFrontmatter(fs.readFileSync(full, 'utf8'));
    const markedMatch = body.match(/<!--\s*HERD:[A-Z]+:START\s*-->([\s\S]*?)<!--\s*HERD:[A-Z]+:END\s*-->/);
    const pool = (markedMatch && markedMatch[1].trim()) ? markedMatch[1] : body;
    const lines = pool
      .split(/\r?\n/)
      .filter((l) => l.trim().startsWith('- '))
      .map(normalizePlaybookLine)
      .filter(Boolean)
      .slice(0, 3);
    playbooks.push({
      title: item.file.replace(/\.md$/, ''),
      kind: item.kind,
      entries: lines,
    });
  }
  const entriesDir = path.join(pbDir, 'Entries');
  const entryCount = fs.existsSync(entriesDir)
    ? fs.readdirSync(entriesDir).filter((f) => f.endsWith('.md')).length
    : 0;
  return { playbooks, entryCount };
}

function readGlobalGraphSlices() {
  if (!fs.existsSync(GLOBAL_GRAPH_PATH)) {
    return { totalNodes: 0, totalLinks: 0, byRepo: {} };
  }
  const raw = JSON.parse(fs.readFileSync(GLOBAL_GRAPH_PATH, 'utf8'));
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const rawLinks = Array.isArray(raw.links) ? raw.links : [];

  // Filter out vendored declaration stubs (.d.ts) and external unowned nodes before computing totals.
  const authoredNodes = rawNodes.filter(
    (n) => !n.external && !String(n.source_file || '').endsWith('.d.ts')
  );
  const authoredIds = new Set(authoredNodes.map((n) => n.id));
  const authoredLinks = rawLinks.filter(
    (l) => authoredIds.has(l.source) && authoredIds.has(l.target) && l.source !== l.target
  );

  const degree = new Map();
  const repoEdgeTotals = new Map();
  const nodeRepoMap = new Map(authoredNodes.map((n) => [n.id, n.repo || 'unknown']));
  for (const l of authoredLinks) {
    degree.set(l.source, (degree.get(l.source) || 0) + 1);
    degree.set(l.target, (degree.get(l.target) || 0) + 1);
    const rA = nodeRepoMap.get(l.source);
    const rB = nodeRepoMap.get(l.target);
    if (rA) repoEdgeTotals.set(rA, (repoEdgeTotals.get(rA) || 0) + 1);
    if (rB && rB !== rA) repoEdgeTotals.set(rB, (repoEdgeTotals.get(rB) || 0) + 1);
  }

  const repoBuckets = new Map();
  const repoAuthoredTotals = new Map();
  for (const n of authoredNodes) {
    const repo = n.repo || 'unknown';
    repoAuthoredTotals.set(repo, (repoAuthoredTotals.get(repo) || 0) + 1);
    if (!repoBuckets.has(repo)) repoBuckets.set(repo, []);
    repoBuckets.get(repo).push({
      id: n.id,
      label: String(n.label || n.id || '').slice(0, 36),
      sourceFile: String(n.source_file || ''),
      community: Number(n.community ?? 0),
      degree: degree.get(n.id) || 0,
    });
  }

  const byRepo = {};
  for (const [repo, list] of repoBuckets.entries()) {
    list.sort((a, b) => b.degree - a.degree);
    const commBuckets = new Map();
    for (const item of list) {
      const c = item.community;
      if (!commBuckets.has(c)) {
        commBuckets.set(c, { id: c, count: 0, topLabel: item.label, maxDeg: -1 });
      }
      const bucket = commBuckets.get(c);
      bucket.count += 1;
      if (item.degree > bucket.maxDeg) {
        bucket.maxDeg = item.degree;
        bucket.topLabel = item.label;
      }
    }
    const communities = [...commBuckets.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 4)
      .map(({ id, count, topLabel }) => ({ id, count, topLabel }));

    const topNodes = list.slice(0, 28);
    const keepIds = new Set(topNodes.map((n) => n.id));
    const subLinks = authoredLinks
      .filter((l) => keepIds.has(l.source) && keepIds.has(l.target))
      .slice(0, 72)
      .map((l) => ({
        source: l.source,
        target: l.target,
        relation: l.relation || 'relates',
      }));
    byRepo[repo] = {
      totalNodes: repoAuthoredTotals.get(repo) || list.length,
      totalEdges: repoEdgeTotals.get(repo) || 0,
      nodes: topNodes,
      links: subLinks,
      communities,
    };
  }

  return {
    totalNodes: authoredNodes.length,
    totalLinks: authoredLinks.length,
    byRepo,
  };
}

function readGitHistory() {
  try {
    const out = execFileSync(
      'git',
      [
        '-C',
        REPO_ROOT,
        'log',
        '-n',
        '18',
        '--date=short',
        '--format=%h\t%ad\t%s\t%(trailers:key=Herd-Role,valueonly,separator=/)\t%(trailers:key=Herd-Verdict,valueonly,separator=/)\t%(trailers:key=Herd-Task,valueonly,separator=/)',
      ],
      { encoding: 'utf8', timeout: 5000 }
    );
    return out
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [sha = '-', date = '-', subject = '', role = '-', verdict = '-', task = '-'] =
          line.split('\t');
        return {
          sha,
          date,
          subject,
          role: role.trim() || '-',
          verdict: verdict.trim() || '-',
          task: task.trim() || '-',
        };
      });
  } catch {
    return [];
  }
}

function readSkillSuites() {
  const skillsRoot = path.join(REPO_ROOT, 'tests', 'skills');
  const suites = [];
  if (fs.existsSync(skillsRoot)) {
    for (const d of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const category = d.name === 'all-skills-combined'
        ? 'full-stack'
        : d.name.includes('+')
          ? 'pairwise'
          : 'isolated';
      suites.push({
        name: d.name,
        category,
        path: `tests/skills/${d.name}`,
        hasRunner: fs.existsSync(path.join(skillsRoot, d.name, 'test.mjs')),
      });
    }
  }
  const extraSuites = [
    { name: 'system-orchestration', category: 'core-system', path: 'tests/system/test-herd-system.mjs' },
    { name: 'obsidian-vault-graphify', category: 'memory-vault', path: 'tests/obsidian-vault/test-vault-and-graph.mjs' },
    { name: 'live-4panel-agents', category: 'multi-agent', path: 'tests/agents/test-live-agents.mjs' },
  ];
  for (const ex of extraSuites) {
    suites.push({
      ...ex,
      hasRunner: fs.existsSync(path.join(REPO_ROOT, ex.path)),
    });
  }

  const reportPath = path.join(REPO_ROOT, 'tests', 'results', 'latest-report.json');
  let latestReport = null;
  if (fs.existsSync(reportPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      latestReport = {
        generatedAt: raw.generatedAt,
        passed: raw.passed,
        failed: raw.failed,
        total: raw.total,
        passRatePct: raw.passRatePct,
        suites: Array.isArray(raw.suites)
          ? raw.suites.map((s) => ({
              name: s.name,
              path: String(s.path || ''),
              passed: s.passed,
              failed: s.failed,
              total: s.total,
              durationMs: s.durationMs,
              exitCode: s.exitCode,
            }))
          : [],
      };
    } catch {
      latestReport = null;
    }
  }
  return { suites, latestReport };
}

function sanitizeHome(value) {
  if (typeof value === 'string') {
    return HOME ? value.replaceAll(HOME, '~') : value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeHome);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeHome(v);
    }
    return out;
  }
  return value;
}

function buildDemoWorkspaceData(suites, latestReport) {
  const mkNodes = (repo, specs) => {
    const nodes = specs.map(([label, sourceFile, community, degree], idx) => ({
      id: `${repo}:n${idx}`,
      label,
      sourceFile,
      community,
      degree,
    }));
    const links = [];
    for (let i = 1; i < nodes.length; i += 1) {
      links.push({ source: nodes[0].id, target: nodes[i].id, relation: 'calls' });
      if (i + 1 < nodes.length && i % 2 === 1) {
        links.push({ source: nodes[i].id, target: nodes[i + 1].id, relation: 'imports' });
      }
    }
    const commBuckets = [];
    const seenComm = new Set();
    for (const n of nodes) {
      if (!seenComm.has(n.community)) {
        seenComm.add(n.community);
        commBuckets.push({ id: n.community, count: Math.max(2, Math.round(n.degree / 4)), topLabel: n.label });
      }
    }
    return {
      totalNodes: nodes.length * 18,
      totalEdges: links.length * 24,
      nodes,
      links,
      communities: commBuckets.filter((c) => c.id < 3).slice(0, 3),
    };
  };

  const demoSpecs = {
    'herd-system': [
      ['herd-ctl', 'system/skills/herd-orchestrator/scripts/herd-ctl', 3, 101],
      ['build_parser()', 'system/skills/herd-orchestrator/scripts/herd-ctl', 0, 52],
      ['HerdError', 'system/skills/herd-orchestrator/scripts/herd-ctl', 1, 47],
      ['colab_maya.py', 'system/colab-maya/colab_maya.py', 2, 41],
      ['run_cmd()', 'system/skills/herd-orchestrator/scripts/herd-ctl', 1, 24],
      ['generate-data.mjs', 'app/scripts/generate-data.mjs', 0, 19],
      ['test-herd-system.mjs', 'tests/system/test-herd-system.mjs', 2, 18],
      ['App.tsx', 'app/src/App.tsx', 1, 15],
    ],
    'edge-gateway': [
      ['router.ts', 'src/router.ts', 0, 64],
      ['verifyJwt()', 'src/auth/jwt.ts', 1, 41],
      ['rateLimiter()', 'src/middleware/limits.ts', 1, 33],
      ['proxyUpstream()', 'src/proxy.ts', 0, 29],
      ['healthCheck()', 'src/health.ts', 2, 18],
    ],
    'billing-engine': [
      ['invoiceLedger', 'src/ledger/invoice.ts', 0, 58],
      ['applyTax()', 'src/tax/vat.ts', 1, 37],
      ['webhookVerify()', 'src/webhooks/verify.ts', 2, 31],
      ['reconcile()', 'src/jobs/reconcile.ts', 0, 22],
    ],
    'ui-design-kit': [
      ['tokens.css', 'src/tokens.css', 0, 48],
      ['DataTable.tsx', 'src/components/DataTable.tsx', 1, 32],
      ['CommandBar.tsx', 'src/components/CommandBar.tsx', 2, 27],
      ['FocusTrap.tsx', 'src/a11y/FocusTrap.tsx', 1, 21],
    ],
    'docs-engine': [
      ['buildIndex()', 'src/indexer.ts', 0, 44],
      ['parseMdx()', 'src/mdx.ts', 1, 29],
      ['searchDocs()', 'src/search.ts', 2, 24],
    ],
  };

  const byRepo = {};
  let totalNodes = 0;
  let totalLinks = 0;
  for (const [repo, specs] of Object.entries(demoSpecs)) {
    byRepo[repo] = mkNodes(repo, specs);
    totalNodes += byRepo[repo].totalNodes;
    totalLinks += byRepo[repo].totalEdges;
  }

  const today = new Date().toISOString().slice(0, 10);
  const projects = Object.entries(byRepo).map(([name, slice], idx) => ({
    name,
    status: idx === 0 ? 'active' : 'indexed',
    gitBranch: 'main',
    lastRole: idx === 0 ? 'reviewer' : '-',
    lastVerdict: idx === 0 ? 'APPROVE' : '-',
    graphNodes: slice.totalNodes,
    graphEdges: slice.totalEdges,
    updated: today,
    hasHtml: idx < 2,
  }));

  return {
    globalGraph: { totalNodes, totalLinks, byRepo },
    projects,
    panels: [
      { role: 'orchestrator', panel: 1, terminal: 'p1', agent: 'neon', model: 'Orchestrator (Neon)', status: 'idle' },
      { role: 'architect', panel: 2, terminal: 'p2', agent: 'carbon', model: 'Gemini 4 Carbon (High)', status: 'idle' },
      { role: 'executor', panel: 3, terminal: 'p3', agent: 'hydrogen', model: 'Gemini 4 Hydrogen', status: 'idle' },
      { role: 'reviewer', panel: 4, terminal: 'p4', agent: 'claude-reviewer', model: 'Claude Sonnet 5.5 (High)', status: 'done' },
    ],
    playbooks: [
      {
        title: 'Cross-Project Lessons',
        kind: 'lesson',
        entries: [
          'Scope HERD_OBSIDIAN_VAULT and HERD_GLOBAL_GRAPH_PATH in isolated tests so live state stays clean.',
          'Always verify installed symlinks and parity diffs after modifying CLI skills or Herdr templates.',
        ],
      },
      {
        title: 'Architecture Decisions',
        kind: 'adr',
        entries: [
          'Use atomic flock locks on .herd/LOCKS.md to guarantee zero overlap between Panel 1 and Panel 3.',
          'Pin upstream inference runtime by commit SHA and protect local loopback tunnels with Bearer tokens.',
        ],
      },
      {
        title: 'Security Patterns',
        kind: 'security',
        entries: [
          'Sanitize HOME paths and disallow host metadata keys before generating UI snapshot bundles.',
          'Fail closed when Colab Maya tunnel is inactive so dispatch-review never auto-spawns billable GPUs.',
        ],
      },
    ],
    entryCount: 6,
    usage: {
      pacing: 'GREEN',
      reviewerBackend: 'claude',
      notes: ['Demo usage snapshot (no live Omarchy telemetry loaded)'],
      agyTelemetryStatus: 'live',
      agy5hUsedPct: 18,
      agy5hRemainingPct: 82,
      agyWeeklyUsedPct: 34,
      agyTodayPrompts: 24,
      agyTodayTokens: 620000,
      codexUsedPct: 100,
      codexRemainingPct: 0,
      codexResetsAt: '2026-12-01T12:00:00Z',
      codexTodayPrompts: 8,
    },
    suites,
    latestReport,
  };
}

function main() {
  const { suites, latestReport } = readSkillSuites();
  const statusJson = FORCE_DEMO
    ? null
    : runJsonCommand('herd-ctl', ['status', '--space', 'Herd System', '--cwd', REPO_ROOT, '--json']);
  const usageJson = FORCE_DEMO ? null : runJsonCommand('herd-ctl', ['usage', '--json']);
  let graphData = FORCE_DEMO ? { totalNodes: 0, totalLinks: 0, byRepo: {} } : readGlobalGraphSlices();
  let projects = FORCE_DEMO ? [] : readVaultProjects(graphData.byRepo);
  let { playbooks, entryCount } = FORCE_DEMO ? { playbooks: [], entryCount: 0 } : readPlaybooks();
  const rawCommits = readGitHistory();
  const commits = FORCE_DEMO ? rawCommits.filter((c) => c.role && c.role !== '-') : rawCommits;

  const roleOrder = ['orchestrator', 'architect', 'executor', 'reviewer'];
  const rolesObj = statusJson?.roles || {};
  let panels = roleOrder
    .filter((r) => rolesObj[r])
    .map((r) => {
      const src = rolesObj[r];
      return {
        role: r,
        panel: Number(src.panel),
        terminal: String(src.terminal || ''),
        agent: String(src.agent || ''),
        model: String(src.model || ''),
        status: String(src.status || 'unknown'),
      };
    });

  const safeLocks = FORCE_DEMO
    ? []
    : (statusJson?.locks || []).map((row) => ({
        ...row,
        paths: String(row.paths || '').replaceAll(HOME, '~'),
        note: String(row.note || '').replaceAll(HOME, '~'),
      }));

  let effectiveUsage = usageJson
    ? {
        pacing: usageJson.pacing,
        reviewerBackend: usageJson.policy?.reviewer_backend ?? 'claude',
        notes: Array.isArray(usageJson.notes) ? usageJson.notes : [],
        agyTelemetryStatus: usageJson.agy?.telemetry_status ?? 'live',
        agy5hUsedPct: usageJson.agy?.session_5h?.used_pct ?? null,
        agy5hRemainingPct: usageJson.agy?.session_5h?.remaining_pct ?? null,
        agyWeeklyUsedPct:
          usageJson.agy?.weekly_7d?.used_pct ??
          usageJson.agy?.weekly?.used_pct ??
          null,
        agyTodayPrompts: usageJson.agy?.today_prompts ?? 0,
        agyTodayTokens: usageJson.agy?.today_tokens ?? 0,
        codexUsedPct: usageJson.codex?.primary_window?.used_pct ?? 0,
        codexRemainingPct: usageJson.codex?.primary_window?.remaining_pct ?? 100,
        codexResetsAt: usageJson.codex?.primary_window?.resets_at ?? '',
        codexTodayPrompts: usageJson.codex?.today_prompts ?? 0,
      }
    : null;

  if (FORCE_DEMO || projects.length === 0 || graphData.totalNodes === 0) {
    const demo = buildDemoWorkspaceData(suites, latestReport);
    if (FORCE_DEMO || graphData.totalNodes === 0) graphData = demo.globalGraph;
    if (FORCE_DEMO || projects.length === 0) projects = demo.projects;
    if (FORCE_DEMO || panels.length === 0) panels = demo.panels;
    if (FORCE_DEMO || playbooks.length === 0) {
      playbooks = demo.playbooks;
      entryCount = demo.entryCount;
    }
    if (FORCE_DEMO || !effectiveUsage) effectiveUsage = demo.usage;
  }

  const snapshot = {
    generatedAt: new Date().toISOString(),
    repoName: 'herd-system',
    vaultLabel: 'Obsidian Studio Vault',
    panels,
    locks: safeLocks,
    usage: effectiveUsage,
    projects,
    playbooks,
    learnedEntriesCount: entryCount,
    globalGraph: graphData,
    commits,
    suites,
    latestReport,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(sanitizeHome(snapshot), null, 2) + '\n', 'utf8');
  console.log(
    `Generated ${OUT_FILE}: ${projects.length} vault projects, ` +
      `${graphData.totalNodes} global graph nodes, ${commits.length} git commits, ${suites.length} test suites`
  );
}

main();
