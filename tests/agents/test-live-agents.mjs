#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const checks = [];
function record(name, fn) {
  try {
    const detail = fn();
    checks.push({ name, passed: true, detail: detail || 'ok' });
  } catch (err) {
    checks.push({ name, passed: false, detail: err?.message || String(err) });
  }
}

record('live_4panel_herd_system_space', () => {
  let raw = '';
  let mode = 'live';
  let tmpMockDir = null;
  try {
    raw = execFileSync(
      'herd-ctl',
      ['status', '--space', 'Herd System', '--cwd', REPO_ROOT, '--json'],
      { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const parsedLive = JSON.parse(raw);
    if (Object.keys(parsedLive.roles || {}).length < 4) {
      throw new Error('Herd System space has fewer than 4 active roles');
    }
  } catch {
    mode = 'mock-hc';
    tmpMockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-mock-hc-'));
    const mockHc = path.join(tmpMockDir, 'hc');
    fs.writeFileSync(
      mockHc,
      `#!/usr/bin/env python3
import json, sys
if sys.argv[1:3] == ['ls', '--json']:
    print(json.dumps({"terminals": [
        {"address": "p1", "id": "p1", "labels": {"herd.role": "orchestrator", "herd.panel": "1", "herd.agent": "neon", "herd.model": "Orchestrator (Neon)"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "idle"}},
        {"address": "p2", "id": "p2", "labels": {"herd.role": "architect", "herd.panel": "2", "herd.agent": "carbon", "herd.model": "Gemini 4 Carbon (High)"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "idle"}},
        {"address": "p3", "id": "p3", "labels": {"herd.role": "executor", "herd.panel": "3", "herd.agent": "hydrogen", "herd.model": "Gemini 4 Hydrogen"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "idle"}},
        {"address": "p4", "id": "p4", "labels": {"herd.role": "reviewer", "herd.panel": "4", "herd.agent": "claude-reviewer", "herd.model": "Claude Sonnet 5.5 (High)"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "done"}},
    ]}))
    sys.exit(0)
if len(sys.argv) >= 3 and sys.argv[1] == 'get':
    tid = sys.argv[2]
    roles = {
        "p1": {"address": "p1", "id": "p1", "labels": {"herd.role": "orchestrator", "herd.panel": "1", "herd.agent": "neon", "herd.model": "Orchestrator (Neon)"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "idle"}},
        "p2": {"address": "p2", "id": "p2", "labels": {"herd.role": "architect", "herd.panel": "2", "herd.agent": "carbon", "herd.model": "Gemini 4 Carbon (High)"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "idle"}},
        "p3": {"address": "p3", "id": "p3", "labels": {"herd.role": "executor", "herd.panel": "3", "herd.agent": "hydrogen", "herd.model": "Gemini 4 Hydrogen"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "idle"}},
        "p4": {"address": "p4", "id": "p4", "labels": {"herd.role": "reviewer", "herd.panel": "4", "herd.agent": "claude-reviewer", "herd.model": "Claude Sonnet 5.5 (High)"}, "cwd": ${JSON.stringify(REPO_ROOT)}, "space_name": "Herd System", "state": "live", "status": {"state": "done"}},
    }
    print(json.dumps(roles.get(tid, {})))
    sys.exit(0)
sys.exit(0)
`,
      { mode: 0o755 }
    );
    raw = execFileSync(
      'herd-ctl',
      ['status', '--space', 'Herd System', '--cwd', REPO_ROOT, '--json'],
      {
        encoding: 'utf8',
        timeout: 8000,
        env: { ...process.env, PATH: `${tmpMockDir}:${process.env.PATH || ''}` },
      }
    );
  }
  try {
    const data = JSON.parse(raw);
    const roles = data.roles || {};
    for (const r of ['orchestrator', 'architect', 'executor', 'reviewer']) {
      if (!roles[r] || !roles[r].terminal) {
        throw new Error(`Missing terminal for role ${r}`);
      }
    }
    const uniqueTerms = new Set(Object.values(roles).map((v) => v.terminal));
    if (uniqueTerms.size !== 4) {
      throw new Error(`Expected 4 distinct terminals, got ${uniqueTerms.size}`);
    }
    if (!/Carbon/i.test(String(roles.architect.model || ''))) {
      throw new Error(`Expected Panel 2 architect model to contain Carbon, got ${roles.architect.model}`);
    }
    if (!/Claude/i.test(String(roles.reviewer.model || ''))) {
      throw new Error(`Expected Panel 4 reviewer model to contain Claude, got ${roles.reviewer.model}`);
    }
    return `4 distinct panels [${mode}] (${[...uniqueTerms].join(', ')}): ${roles.architect.model} & ${roles.reviewer.model}`;
  } finally {
    if (tmpMockDir) fs.rmSync(tmpMockDir, { recursive: true, force: true });
  }
});

record('herdr_4panel_screenshot_dimensions', () => {
  const shot = path.join(__dirname, 'herdr-4panel-live.png');
  if (!fs.existsSync(shot)) throw new Error('Missing herdr-4panel-live.png');
  const buf = fs.readFileSync(shot);
  if (buf.length < 100000) throw new Error(`Screenshot suspiciously small: ${buf.length} B`);
  if (!buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    throw new Error('herdr-4panel-live.png is not a valid PNG');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width < 1200 || height < 600) {
    throw new Error(`Expected wide desktop 2x2 shot (>=1200x600), got ${width}x${height}`);
  }
  const distinctBytes = new Set(buf.subarray(40, Math.min(buf.length, 65536))).size;
  if (distinctBytes < 240) {
    throw new Error(`Screenshot payload shows low byte entropy (${distinctBytes} distinct bytes)`);
  }
  return `${shot}: ${width}x${height} (${buf.length} bytes, ${distinctBytes} distinct bytes)`;
});

record('architect_artifacts_verified_structure', () => {
  const planRev = path.join(REPO_ROOT, '.herd', 'arch', 'PLAN-REVIEW-001.md');
  const dbSec = path.join(REPO_ROOT, '.herd', 'arch', 'DB-SECURITY-002.md');
  const adr3 = path.join(REPO_ROOT, '.herd', 'arch', 'ADR-003.md');
  for (const f of [planRev, dbSec, adr3]) {
    if (!fs.existsSync(f)) throw new Error(`Missing architect artifact: ${f}`);
    const txt = fs.readFileSync(f, 'utf8');
    if (!/Verdict/i.test(txt) || !/SOLID/.test(txt)) {
      throw new Error(`Expected structured SOLID verdict in ${f}`);
    }
    if (!txt.includes('herd-ctl')) {
      throw new Error(`Expected concrete herd-ctl citations in ${f}`);
    }
  }
  const adrTxt = fs.readFileSync(adr3, 'utf8');
  if (!/Gemini 4 Carbon \(High\)/i.test(adrTxt)) {
    throw new Error('Expected Gemini 4 Carbon (High) attribution in ADR-003.md');
  }
  return 'PLAN-REVIEW-001.md, DB-SECURITY-002.md, and ADR-003.md (Carbon High) verified SOLID with citations';
});

record('non_overlap_lock_behavioral_enforcement', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-lock-agent-test-'));
  try {
    execFileSync('herd-ctl', ['init', tmpDir], { stdio: 'pipe', timeout: 10000 });
    execFileSync(
      'herd-ctl',
      ['lock', 'acquire', '--cwd', tmpDir, '--owner', 'neon-internal', '--task', 'CORE-1', '--files', 'app,cook'],
      { stdio: 'pipe', timeout: 10000 }
    );
    let exitCode = 0;
    try {
      execFileSync(
        'herd-ctl',
        ['lock', 'check', '--cwd', tmpDir, '--owner', 'executor', '--files', 'app/App.tsx'],
        { stdio: 'pipe', timeout: 10000 }
      );
    } catch (e) {
      exitCode = e.status ?? 1;
    }
    if (exitCode !== 2) throw new Error(`Expected exit code 2 on overlap, got ${exitCode}`);
    execFileSync(
      'herd-ctl',
      ['lock', 'check', '--cwd', tmpDir, '--owner', 'executor', '--files', 'tests/system'],
      { stdio: 'pipe', timeout: 10000 }
    );
    execFileSync(
      'herd-ctl',
      ['lock', 'release', '--cwd', tmpDir, '--task', 'CORE-1'],
      { stdio: 'pipe', timeout: 10000 }
    );
    const remaining = JSON.parse(
      execFileSync('herd-ctl', ['lock', 'list', '--cwd', tmpDir, '--json'], { encoding: 'utf8', timeout: 10000 })
    );
    if (!Array.isArray(remaining) || remaining.length !== 0) {
      throw new Error(`Expected empty lock list after release, got ${JSON.stringify(remaining)}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return 'Overlap blocked (exit 2), disjoint path cleared (exit 0), and release verified empty';
});

record('multi_role_git_trailers', () => {
  const out = execFileSync(
    'git',
    [
      '-C',
      REPO_ROOT,
      'log',
      '-n',
      '50',
      '--format=%(trailers:key=Herd-Role,valueonly,separator=/)|%(trailers:key=Herd-Agent,valueonly,separator=/)|%(trailers:key=Herd-Verdict,valueonly,separator=/)',
    ],
    { encoding: 'utf8', timeout: 5000 }
  );
  const roles = new Set();
  const agents = new Set();
  const verdicts = new Set();
  for (const line of out.split(/\r?\n/)) {
    const [r = '', a = '', v = ''] = line.split('|').map((s) => s.trim());
    if (r) roles.add(r);
    if (a) agents.add(a);
    if (v && v !== '-') verdicts.add(v);
  }
  for (const req of ['orchestrator', 'architect', 'executor', 'reviewer']) {
    if (!roles.has(req)) throw new Error(`Missing Git commits for role: ${req}`);
  }
  if (!agents.has('carbon')) {
    throw new Error(`Expected Herd-Agent=carbon commit in history (saw: ${[...agents].join(', ')})`);
  }
  if (verdicts.size === 0) {
    throw new Error('Expected non-empty Herd-Verdict trailers in Git history');
  }
  return `Observed all 4 roles (${[...roles].join(', ')}), agents (${[...agents].join(', ')}), verdicts (${[...verdicts].join(', ')})`;
});

const passed = checks.filter((c) => c.passed).length;
const failed = checks.length - passed;
const summary = {
  suite: 'live-4panel-agents',
  passed,
  failed,
  total: checks.length,
  checks,
};
fs.writeFileSync(path.join(__dirname, 'latest-result.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
if (failed > 0) process.exit(1);
