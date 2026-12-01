#!/usr/bin/env node
/**
 * Comprehensive integration test suite for herd-system CLI, locking, Git guards,
 * worktrees, usage/queue/schedule dry-run, live parity, and $HOME safety guards.
 *
 * All mutable operations run inside an isolated /tmp directory with isolated
 * HOME, HERD_OBSIDIAN_VAULT, and --config paths so live Studio Vault,
 * ~/.codex/config.toml, ~/.config/herd/scheduler.json, ~/.herdr/worktrees,
 * and $HOME remain untouched.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');
const REPO_HERD_CTL = path.join(
  REPO_ROOT,
  'system',
  'skills',
  'herd-orchestrator',
  'scripts',
  'herd-ctl'
);
const REAL_HOME = os.homedir();
const LIVE_VAULT_DIR = path.join(REAL_HOME, 'Documents', 'Obsidian Vault');
const LIVE_CODEX_CONFIG = path.join(REAL_HOME, '.codex', 'config.toml');
const LIVE_SCHEDULER_CFG = path.join(REAL_HOME, '.config', 'herd', 'scheduler.json');
const LIVE_WORKTREES_DIR = path.join(REAL_HOME, '.herdr', 'worktrees');

function sha256IfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function statMtimeIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return fs.statSync(filePath).mtimeMs;
}

const BASE_ENV = { ...process.env };
delete BASE_ENV.HC_TERMINAL_ID;

function runSync(cmd, args, options = {}) {
  const { cwd = REPO_ROOT, env = BASE_ENV, timeout = 30000 } = options;
  try {
    const stdout = execFileSync(cmd, args, {
      cwd,
      env,
      timeout,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      code: typeof err.status === 'number' ? err.status : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : String(err.stdout || ''),
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.stderr || ''),
    };
  }
}

async function runAsync(cmd, args, options = {}) {
  const { cwd = REPO_ROOT, env = BASE_ENV, timeout = 30000 } = options;
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      env,
      timeout,
      encoding: 'utf8',
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : String(err.stdout || ''),
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.stderr || ''),
    };
  }
}

function assertExit(res, expectedCode, context) {
  assert.equal(
    res.code,
    expectedCode,
    `${context}: expected exit ${expectedCode}, got ${res.code}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`
  );
}

function resolveHerdCtlBin() {
  const res = runSync('which', ['herd-ctl']);
  assertExit(res, 0, 'which herd-ctl');
  const binPath = res.stdout.trim();
  assert.ok(binPath.length > 0 && fs.existsSync(binPath), 'herd-ctl binary must exist in PATH');
  return binPath;
}

function setupTempGitRepo(baseDir, name, extraEnv = {}) {
  const repoDir = path.join(baseDir, name);
  fs.mkdirSync(repoDir, { recursive: true });
  const env = { ...BASE_ENV, ...extraEnv };
  const initRes = runSync('herd-ctl', ['init', repoDir], { cwd: baseDir, env });
  assertExit(initRes, 0, `herd-ctl init ${name}`);
  assertExit(runSync('git', ['-C', repoDir, 'config', 'user.name', 'Herd Test Runner'], { env }), 0, 'git config user.name');
  assertExit(runSync('git', ['-C', repoDir, 'config', 'user.email', 'herd-test@example.com'], { env }), 0, 'git config user.email');
  return repoDir;
}

function setupMockVault(vaultDir) {
  fs.mkdirSync(path.join(vaultDir, '02 - Projects'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, '03 - Playbooks & Lessons', 'Entries'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, '99 - Code Graphs'), { recursive: true });
  fs.writeFileSync(
    path.join(vaultDir, '00 - Studio HQ.md'),
    '# Studio HQ\n\n<!-- HERD:PROJECTS:START -->\n<!-- HERD:PROJECTS:END -->\n',
    'utf8'
  );
}

function writeUsageFixture(
  homeDir,
  { agy5hPct, agyWkPct = 0.1, codexPct, agyResetsAt, codexResetsAt, agyTodayTokens = 12000 }
) {
  const usageDir = path.join(homeDir, '.local', 'state', 'omarchy', 'agents', 'usage');
  fs.mkdirSync(usageDir, { recursive: true });
  const future5h = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
  const futureWk = new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString();
  const r5 = agyResetsAt !== undefined ? agyResetsAt : future5h;
  const rW = agyResetsAt !== undefined ? agyResetsAt : futureWk;
  const rC = codexResetsAt !== undefined ? codexResetsAt : futureWk;

  fs.writeFileSync(
    path.join(usageDir, 'agy.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'agy',
      tierLabel: 'Pro',
      updatedAt: new Date().toISOString(),
      limits: [
        { label: 'Session (5-hour)', title: 'Session', percent: agy5hPct, resetsAt: r5 },
        { label: 'Weekly (7-day)', title: 'Weekly', percent: agyWkPct, resetsAt: rW },
      ],
      todayPrompts: 10,
      todayTotalTokens: agyTodayTokens,
      todayTokensByModel: { 'gemini-4-hydrogen-xhigh': agyTodayTokens },
    }),
    'utf8'
  );

  fs.writeFileSync(
    path.join(usageDir, 'codex.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'codex',
      tierLabel: 'Go',
      updatedAt: new Date().toISOString(),
      limits: [
        { label: '720h window', percent: codexPct, resetsAt: rC },
      ],
      todayPrompts: 2,
      todayTotalTokens: 4500,
    }),
    'utf8'
  );
}

function setupMockHcAndHerdrApp(binDir) {
  fs.mkdirSync(binDir, { recursive: true });

  const terminals = {
    t201: { role: 'orchestrator', panel: '1', agent: 'neon', model: 'Orchestrator (Neon)', space: 'sp-alpha', spaceName: 'SpaceAlpha', state: 'idle' },
    t202: { role: 'architect', panel: '2', agent: 'carbon', model: 'Gemini 4 Carbon (High)', space: 'sp-alpha', spaceName: 'SpaceAlpha', state: 'idle' },
    t203: { role: 'executor', panel: '3', agent: 'hydrogen', model: 'Gemini 4 Hydrogen', space: 'sp-alpha', spaceName: 'SpaceAlpha', state: 'idle' },
    t204: { role: 'reviewer', panel: '4', agent: 'claude-reviewer', model: 'Claude Sonnet 5.5 (High)', space: 'sp-alpha', spaceName: 'SpaceAlpha', state: 'idle' },
    t301: { role: 'orchestrator', panel: '1', agent: 'neon', model: 'Orchestrator (Neon)', space: 'sp-beta', spaceName: 'SpaceBeta', state: 'idle' },
    t302: { role: 'architect', panel: '2', agent: 'carbon', model: 'Gemini 4 Carbon (High)', space: 'sp-beta', spaceName: 'SpaceBeta', state: 'idle' },
    t303: { role: 'executor', panel: '3', agent: 'hydrogen', model: 'Gemini 4 Hydrogen', space: 'sp-beta', spaceName: 'SpaceBeta', state: 'idle' },
    t304: { role: 'reviewer', panel: '4', agent: 'claude-reviewer', model: 'Claude Sonnet 5.5 (High)', space: 'sp-beta', spaceName: 'SpaceBeta', state: 'idle' },
  };

  const hcScript = `#!/usr/bin/env node
const terminals = ${JSON.stringify(terminals)};
const args = process.argv.slice(2);
if (args[0] === 'ls') {
  const list = Object.keys(terminals).map((addr) => ({
    address: addr,
    state: 'live',
    status: terminals[addr].state,
    where: terminals[addr].spaceName + ' / Agents',
  }));
  console.log(JSON.stringify({ terminals: list }));
  process.exit(0);
}
if (args[0] === 'get') {
  const addr = args[1];
  const t = terminals[addr];
  if (!t) process.exit(1);
  console.log(JSON.stringify({
    address: addr,
    state: 'live',
    cwd: '/tmp',
    status: { state: t.state },
    foreground: { name: 'agy', cwd: '/tmp', argv: [] },
    labels: {
      'herd.role': t.role,
      'herd.panel': t.panel,
      'herd.agent': t.agent,
      'herd.model': t.model,
      'herdr.space': t.space,
      'herdr.tab': 'tab-1',
      where: t.spaceName + ' / Agents',
    },
  }));
  process.exit(0);
}
process.exit(1);
`;

  const herdrAppScript = `#!/usr/bin/env node
const terminals = ${JSON.stringify(terminals)};
if (process.argv[2] === 'ls') {
  const spaces = ['SpaceAlpha', 'SpaceBeta'].map((spName, idx) => {
    const spId = idx === 0 ? 'sp-alpha' : 'sp-beta';
    const items = Object.entries(terminals)
      .filter(([, t]) => t.spaceName === spName)
      .map(([addr, t]) => ({ pane: 'pane-' + addr, terminal: addr, role: t.role }));
    return {
      id: spId,
      name: spName,
      active: idx === 0,
      tabs: [{ id: 'tab-' + spId, name: 'Agents', active: true, terminals: items }],
    };
  });
  console.log(JSON.stringify({ spaces }));
  process.exit(0);
}
process.exit(1);
`;

  const hcPath = path.join(binDir, 'hc');
  const herdrPath = path.join(binDir, 'herdr-app');
  fs.writeFileSync(hcPath, hcScript, { mode: 0o755 });
  fs.writeFileSync(herdrPath, herdrAppScript, { mode: 0o755 });
}

async function main() {
  const suiteStart = Date.now();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-system-test-'));
  const pycacheDir = path.join(tmpRoot, 'pycache');
  const tmpVault = path.join(tmpRoot, 'mock-vault');
  setupMockVault(tmpVault);

  const uniqueSuffix = `${process.pid}-${Date.now()}`;
  const tmpRepoName = `herd-test-repo-${uniqueSuffix}`;
  const liveVaultProjectHub = path.join(LIVE_VAULT_DIR, '02 - Projects', tmpRepoName);
  const liveWorktreeProjectDir = path.join(LIVE_WORKTREES_DIR, tmpRepoName);

  const codexBeforeSha = sha256IfExists(LIVE_CODEX_CONFIG);
  const schedulerBeforeMtime = statMtimeIfExists(LIVE_SCHEDULER_CFG);
  const liveHubExistedBefore = fs.existsSync(liveVaultProjectHub);
  const liveWtExistedBefore = fs.existsSync(liveWorktreeProjectDir);

  const checks = [];

  async function runCheck(id, category, name, fn) {
    const t0 = Date.now();
    try {
      const details = await fn();
      checks.push({
        id,
        category,
        name,
        status: 'pass',
        passed: true,
        durationMs: Date.now() - t0,
        details: details || 'ok',
      });
    } catch (err) {
      checks.push({
        id,
        category,
        name,
        status: 'fail',
        passed: false,
        durationMs: Date.now() - t0,
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  let herdCtlBin = '';
  let mainTmpRepo = '';
  let tmpSchedConfig = '';

  try {
    // -------------------------------------------------------------------------
    // 1. herd-ctl CLI commands & py_compile
    // -------------------------------------------------------------------------
    await runCheck('cli.py_compile', 'cli', 'py_compile repo and live herd-ctl scripts', () => {
      herdCtlBin = resolveHerdCtlBin();
      const realScript = fs.realpathSync(herdCtlBin);
      const env = { ...process.env, PYTHONPYCACHEPREFIX: pycacheDir };
      assertExit(runSync('python3', ['-m', 'py_compile', REPO_HERD_CTL], { env }), 0, 'py_compile repo herd-ctl');
      assertExit(runSync('python3', ['-m', 'compileall', '-q', path.join(path.dirname(REPO_HERD_CTL), 'herd_lib')], { env }), 0, 'compileall repo herd_lib');
      assertExit(runSync('python3', ['-m', 'py_compile', realScript], { env }), 0, 'py_compile live herd-ctl');
      assertExit(runSync('python3', ['-m', 'compileall', '-q', path.join(path.dirname(realScript), 'herd_lib')], { env }), 0, 'compileall live herd_lib');
      return `compiled ${REPO_HERD_CTL}, herd_lib & ${realScript}`;
    });

    await runCheck('cli.help_subcommands', 'cli', 'herd-ctl --help and subcommand parsers', () => {
      const subcommands = [
        [],
        ['status', '--help'],
        ['resolve', '--help'],
        ['init', '--help'],
        ['lock', '--help'],
        ['git-record', '--help'],
        ['git-history', '--help'],
        ['worktree', '--help'],
        ['pr', '--help'],
        ['issue', '--help'],
        ['usage', '--help'],
        ['queue', '--help'],
        ['schedule', '--help'],
        ['memory', '--help'],
        ['graph-obsidian', '--help'],
        ['dispatch-architect', '--help'],
        ['dispatch-executor', '--help'],
        ['dispatch-review', '--help'],
        ['dispatch-intake', '--help'],
        ['bootstrap', '--help'],
        ['colab', '--help'],
      ];
      for (const args of subcommands) {
        const res = runSync('herd-ctl', [...args, ...(args.length ? [] : ['--help'])]);
        assertExit(res, 0, `herd-ctl ${args.join(' ')}`);
        assert.ok(res.stdout.includes('usage: herd-ctl'), `missing usage header for ${args.join(' ')}`);
      }
      return `verified ${subcommands.length} CLI parser entrypoints`;
    });

    await runCheck('cli.status_and_resolve', 'cli', 'herd-ctl status --json and role alias resolution', () => {
      const stRes = runSync('herd-ctl', ['status', '--cwd', REPO_ROOT, '--json']);
      assertExit(stRes, 0, 'herd-ctl status --json');
      const status = JSON.parse(stRes.stdout);
      assert.equal(status.cwd, REPO_ROOT);
      assert.ok(Array.isArray(status.locks), 'status.locks must be array');
      for (const role of ['orchestrator', 'architect', 'executor', 'reviewer']) {
        assert.ok(status.roles?.[role], `missing role ${role} in status JSON`);
      }

      const aliasMap = [
        ['neon', status.roles.orchestrator.terminal],
        ['carbon', status.roles.architect.terminal],
        ['hydrogen', status.roles.executor.terminal],
        ['claude', status.roles.reviewer.terminal],
        ['sonnet', status.roles.reviewer.terminal],
        ['opus', status.roles.reviewer.terminal],
        ['codex', status.roles.reviewer.terminal],
        ['terra', status.roles.reviewer.terminal],
      ];
      let resolvedCount = 0;
      for (const [alias, expectedTerm] of aliasMap) {
        if (!expectedTerm) continue;
        const r = runSync('herd-ctl', ['resolve', alias, '--cwd', REPO_ROOT]);
        assertExit(r, 0, `herd-ctl resolve ${alias}`);
        assert.equal(r.stdout.trim(), expectedTerm, `alias ${alias} resolved unexpectedly`);
        resolvedCount += 1;
      }

      const badRole = runSync('herd-ctl', ['resolve', 'nonexistent-role', '--cwd', REPO_ROOT]);
      assertExit(badRole, 2, 'herd-ctl resolve invalid role');
      assert.match(badRole.stderr, /Unknown role/);
      const retiredArgon = runSync('herd-ctl', ['resolve', 'argon', '--cwd', REPO_ROOT]);
      assertExit(retiredArgon, 2, 'herd-ctl resolve deprecated argon role');
      assert.match(retiredArgon.stderr, /Unknown role/);
      assert.equal(fs.existsSync(path.join(REPO_ROOT, 'system', 'herdr-core', 'templates', 'argon-architect.md')), false, 'retired argon-architect.md must not exist');
      return `status JSON valid; ${resolvedCount} role aliases resolved; invalid/retired roles exit 2`;
    });

    await runCheck('cli.label_current_argv_priority', 'cli', 'label-current --auto prefers foreground.argv over scrollback mentions', () => {
      const lblRoot = path.join(tmpRoot, 'label-auto');
      const lblBin = path.join(lblRoot, 'bin');
      const lblLog = path.join(lblRoot, 'hc-labels.log');
      fs.mkdirSync(lblBin, { recursive: true });
      const terms = {
        t401: {
          app: 'antigravity',
          argv: ['agy', '--model', 'gemini-pro-orchestrator-neon', '--mode', 'auto'],
          screen: 'Gemini 4 Carbon\nClaude Sonnet 5.5\nHandoff discussion in scrollback only',
        },
        t402: {
          app: 'antigravity',
          argv: ['agy', '--model', 'gemini-4-carbon-high', '--mode', 'auto'],
          screen: 'Gemini 4 Carbon (High)',
        },
        t403: {
          app: 'antigravity',
          argv: ['agy', '--model', 'gemini-4-hydrogen-xhigh', '--mode', 'auto'],
          screen: 'Gemini 4 Hydrogen (XHigh)',
        },
        t404: {
          app: 'antigravity',
          argv: ['agy', '--model', 'claude-sonnet-5-5-high', '--mode', 'auto'],
          screen: 'Claude Sonnet 5.5 (High)',
        },
      };
      const hcMock = `#!/usr/bin/env node
const fs = require('node:fs');
const terms = ${JSON.stringify(terms)};
const args = process.argv.slice(2);
if (args[0] === 'ls') {
  console.log(JSON.stringify({ terminals: Object.keys(terms).map((a) => ({ address: a, state: 'live', where: 'Mock / Agents' })) }));
  process.exit(0);
}
if (args[0] === 'get') {
  const t = terms[args[1]];
  if (!t) process.exit(1);
  console.log(JSON.stringify({ address: args[1], state: 'live', status: { state: 'idle', app: t.app }, foreground: { name: 'agy', argv: t.argv }, labels: {} }));
  process.exit(0);
}
if (args[0] === 'read') {
  const t = terms[args[1]];
  console.log(t ? t.screen : '');
  process.exit(0);
}
if (args[0] === 'label') {
  fs.appendFileSync(${JSON.stringify(lblLog)}, args.slice(1).join(' ') + '\\n');
  process.exit(0);
}
process.exit(1);
`;
      const herdrMock = `#!/usr/bin/env node
if (process.argv[2] === 'ls') {
  console.log(JSON.stringify({ spaces: [{ id: 'sp-lbl', name: 'Mock', active: true, tabs: [{ id: 'tb1', name: 'Agents', active: true, terminals: ['t401','t402','t403','t404'].map((a)=>({ terminal: a })) }] }] }));
  process.exit(0);
}
process.exit(1);
`;
      fs.writeFileSync(path.join(lblBin, 'hc'), hcMock, { mode: 0o755 });
      fs.writeFileSync(path.join(lblBin, 'herdr-app'), herdrMock, { mode: 0o755 });
      const env = { ...process.env, PATH: `${lblBin}${path.delimiter}${process.env.PATH || ''}` };
      const res = runSync('herd-ctl', ['label-current', '--auto'], { env });
      assertExit(res, 0, 'herd-ctl label-current --auto');
      const applied = fs.readFileSync(lblLog, 'utf8');
      assert.match(applied, /^t401 herd\.role=orchestrator/m);
      assert.match(applied, /^t402 herd\.role=architect/m);
      assert.match(applied, /^t403 herd\.role=executor/m);
      assert.match(applied, /^t404 herd\.role=reviewer/m);
      return 'verified argv-first assignment keeps Neon pane orchestrator despite Carbon/Claude scrollback mentions';
    });

    await runCheck('cli.dispatch_review_backend_failover_and_agent_attr', 'cli', 'dispatch-review --backend failover, auto-reap, and Herd-Agent attribution', () => {
      const failRoot = path.join(tmpRoot, 'failover-test');
      const failBin = path.join(failRoot, 'bin');
      const failLog = path.join(failRoot, 'hc-calls.log');
      const stateFile = path.join(failRoot, 'hc-state.json');
      const failRepo = setupTempGitRepo(failRoot, 'failover-repo', { HERD_OBSIDIAN_VAULT: tmpVault });
      fs.mkdirSync(failBin, { recursive: true });

      const writeHcState = (terminals) => {
        fs.writeFileSync(stateFile, JSON.stringify({ terminals }), 'utf8');
      };

      const hcFailMock = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
fs.appendFileSync(${JSON.stringify(failLog)}, JSON.stringify(args) + '\\n');
if (args[0] === 'ls') {
  console.log(JSON.stringify({ terminals: state.terminals }));
  process.exit(0);
}
if (args[0] === 'get') {
  const found = state.terminals.find((t) => t.address === args[1]);
  if (!found) process.exit(1);
  console.log(JSON.stringify(found));
  process.exit(0);
}
if (args[0] === 'run') {
  console.log(JSON.stringify({ address: 't901', first_message: { sent: true } }));
  process.exit(0);
}
if (args[0] === 'wait') {
  console.log(JSON.stringify({ ended: true, status: 'done', reason: 'status' }));
  process.exit(0);
}
if (args[0] === 'kill' || args[0] === 'rm' || args[0] === 'send') {
  process.exit(0);
}
process.exit(1);
`;
      fs.writeFileSync(path.join(failBin, 'hc'), hcFailMock, { mode: 0o755 });
      const env = {
        ...process.env,
        HOME: failRoot,
        PATH: `${failBin}${path.delimiter}${process.env.PATH || ''}`,
        HC_TERMINAL_ID: 't501',
        HERD_OBSIDIAN_VAULT: tmpVault,
      };

      // Case A: zero live Panel 4 -> --backend gemini spawns gemini-reviewer-carbon
      writeHcState([
        {
          address: 't501',
          state: 'live',
          cwd: failRepo,
          status: { state: 'idle', app: 'antigravity' },
          foreground: { name: 'agy', argv: ['agy', '--model', 'gemini-pro-orchestrator-neon'] },
          labels: { 'herd.role': 'orchestrator', 'herd.agent': 'neon', 'herd.space_name': 'FailSpace' },
        },
      ]);
      const resA = runSync(
        'herd-ctl',
        ['dispatch-review', '--backend', 'gemini', '--cwd', failRepo, '--scope', 'gemini fallback without panel 4'],
        { env }
      );
      assertExit(resA, 0, 'dispatch-review --backend gemini without Panel 4');
      assert.match(resA.stdout, /Dispatched REVIEWER-GEMINI review REV-001 -> spawned review-gemini-001/);

      // Case B: --backend gemini --ultra --wait -> spawns gemini-reviewer-xhigh and auto-reaps via kill + rm
      const resB = runSync(
        'herd-ctl',
        ['dispatch-review', '--backend', 'gemini', '--ultra', '--wait', '--cwd', failRepo, '--scope', 'ultra gemini reap'],
        { env }
      );
      assertExit(resB, 0, 'dispatch-review --backend gemini --ultra --wait');
      assert.match(resB.stdout, /Dispatched REVIEWER-XHIGH review REV-002 -> spawned review-xhigh-002/);

      // Case C: Codex Panel 4 live + --backend claude -> spawns claude-reviewer instead of Codex send
      writeHcState([
        {
          address: 't501',
          state: 'live',
          cwd: failRepo,
          status: { state: 'idle', app: 'antigravity' },
          foreground: { name: 'agy', argv: ['agy', '--model', 'gemini-pro-orchestrator-neon'] },
          labels: { 'herd.role': 'orchestrator', 'herd.agent': 'neon', 'herd.space_name': 'FailSpace' },
        },
        {
          address: 't504',
          state: 'live',
          cwd: failRepo,
          status: { state: 'idle', app: 'codex' },
          foreground: { name: 'codex', argv: ['codex', '-p', 'reviewer'] },
          labels: { 'herd.role': 'reviewer', 'herd.agent': 'codex-reviewer', 'herd.model': 'GPT-5.6 Terra (MAX)', 'herd.space_name': 'FailSpace' },
        },
        {
          address: 't99',
          state: 'live',
          cwd: failRepo,
          template: 'gemini-reviewer-xhigh',
          status: { state: 'working', app: 'antigravity' },
          labels: {},
        },
      ]);
      const resC = runSync(
        'herd-ctl',
        ['dispatch-review', '--backend', 'claude', '--cwd', failRepo, '--scope', 'claude override on codex panel 4'],
        { env }
      );
      assertExit(resC, 0, 'dispatch-review --backend claude on codex space');
      assert.match(resC.stdout, /Dispatched REVIEWER-CLAUDE review REV-003 -> spawned review-claude-003/);

      // Case C2: Default dispatch-review WITH matching Codex Panel 4 must STILL spawn a fresh chat (context=fresh), never hc send t504
      const resFresh = runSync(
        'herd-ctl',
        ['dispatch-review', '--cwd', failRepo, '--scope', 'default fresh context on matching codex panel 4'],
        { env }
      );
      assertExit(resFresh, 0, 'dispatch-review default fresh context');
      assert.match(resFresh.stdout, /Dispatched REVIEWER-CODEX review REV-004 -> spawned review-codex-004 .*context=fresh/);

      // Case C3: Explicit --reuse-session opts back into sending to persistent Panel 4 (t504)
      const resReuse = runSync(
        'herd-ctl',
        ['dispatch-review', '--reuse-session', '--cwd', failRepo, '--scope', 'explicit reuse-session check'],
        { env }
      );
      assertExit(resReuse, 0, 'dispatch-review --reuse-session');
      assert.match(resReuse.stdout, /Dispatched STANDARD review REV-005 -> reviewer \(t504\) \| context=reuse-session/);

      // Case C4: Gemini Panel 4 without --backend spawns gemini-reviewer-carbon in fresh context
      writeHcState([
        {
          address: 't501',
          state: 'live',
          cwd: failRepo,
          status: { state: 'idle', app: 'antigravity' },
          foreground: { name: 'agy', argv: ['agy', '--model', 'gemini-pro-orchestrator-neon'] },
          labels: { 'herd.role': 'orchestrator', 'herd.agent': 'neon', 'herd.space_name': 'FailSpace' },
        },
        {
          address: 't505',
          state: 'live',
          cwd: failRepo,
          status: { state: 'idle', app: 'antigravity' },
          foreground: { name: 'agy', argv: ['agy', '--model', 'gemini-4-carbon-high'] },
          labels: { 'herd.role': 'reviewer', 'herd.agent': 'gemini-reviewer-carbon', 'herd.model': 'Gemini 4 Carbon (High)', 'herd.space_name': 'FailSpace' },
        },
        {
          address: 't99',
          state: 'live',
          cwd: failRepo,
          template: 'gemini-reviewer-xhigh',
          status: { state: 'working', app: 'antigravity' },
          labels: {},
        },
      ]);
      const resGemPanel = runSync(
        'herd-ctl',
        ['dispatch-review', '--cwd', failRepo, '--scope', 'gemini panel 4 auto-template check'],
        { env }
      );
      assertExit(resGemPanel, 0, 'dispatch-review with Gemini Panel 4');
      assert.match(resGemPanel.stdout, /Dispatched REVIEWER-GEMINI review REV-006 -> spawned review-gemini-006 .*context=fresh/);

      // Case C5: Explicit --backend gemini --reuse-session on live Gemini Panel 4 (t505) sends to t505 without spawning
      const resGemReuse = runSync(
        'herd-ctl',
        ['dispatch-review', '--backend', 'gemini', '--reuse-session', '--cwd', failRepo, '--scope', 'explicit gemini reuse check'],
        { env }
      );
      assertExit(resGemReuse, 0, 'dispatch-review --backend gemini --reuse-session');
      assert.match(resGemReuse.stdout, /Dispatched STANDARD review REV-007 -> reviewer \(t505\) \| context=reuse-session/);

      // Case C6: Explicit --backend colab --reuse-session must fail closed (exit 2)
      const resColabReuse = runSync(
        'herd-ctl',
        ['dispatch-review', '--backend', 'colab', '--reuse-session', '--cwd', failRepo, '--scope', 'colab reuse invalid'],
        { env }
      );
      assertExit(resColabReuse, 2, 'dispatch-review --backend colab --reuse-session must fail closed');

      // Case C7: Standard dispatch-review (without --ultra) on an Ultra Panel 4 MUST remain standard (not silently escalate)
      const ultraPanels = [
        ['Claude Opus 5.5 (High)', 'agy', ['agy', '--model', 'claude-opus-5-5-high'], 'review-claude-008', 'claude-reviewer', 'Claude Sonnet 5.5 (High)'],
        ['GPT-5.6 Terra (ULTRA)', 'codex', ['codex', '-p', 'reviewer-ultra'], 'review-codex-009', 'codex-reviewer', 'gpt-5.6-terra (MAX)'],
        ['Gemini 4 Neon (XHigh)', 'agy', ['agy', '--model', 'gemini-4-neon-xhigh'], 'review-gemini-010', 'gemini-reviewer-carbon', 'gemini-4-carbon-high (Gemini Carbon Fallback)'],
      ];
      ultraPanels.forEach(([modelLabel, appName, argv, expWorker, expTmpl, expModel], idx) => {
        writeHcState([
          {
            address: 't501',
            state: 'live',
            cwd: failRepo,
            status: { state: 'idle', app: 'antigravity' },
            foreground: { name: 'agy', argv: ['agy', '--model', 'gemini-pro-orchestrator-neon'] },
            labels: { 'herd.role': 'orchestrator', 'herd.agent': 'neon', 'herd.space_name': 'FailSpace' },
          },
          {
            address: 't506',
            state: 'live',
            cwd: failRepo,
            status: { state: 'idle', app: appName },
            foreground: { name: appName === 'codex' ? 'codex' : 'agy', argv },
            labels: { 'herd.role': 'reviewer', 'herd.agent': expTmpl, 'herd.model': modelLabel, 'herd.space_name': 'FailSpace' },
          },
          {
            address: 't99',
            state: 'live',
            cwd: failRepo,
            template: 'gemini-reviewer-xhigh',
            status: { state: 'working', app: 'antigravity' },
            labels: {},
          },
        ]);
        const rStd = runSync(
          'herd-ctl',
          ['dispatch-review', '--cwd', failRepo, '--scope', `standard review on ${modelLabel}`],
          { env }
        );
        assertExit(rStd, 0, `standard review on ${modelLabel}`);
        assert.ok(rStd.stdout.includes(`spawned ${expWorker}`), `expected ${expWorker}, got: ${rStd.stdout}`);
        const reqNum = String(8 + idx).padStart(3, '0');
        const reqBody = fs.readFileSync(path.join(failRepo, '.herd', 'reviews', `REQ-${reqNum}.md`), 'utf8');
        assert.ok(reqBody.includes(`\`${expModel}\` (\`context=fresh\`)`), `REQ-${reqNum}.md must record ${expModel} (not Ultra)`);
      });

      const loggedCalls = fs
        .readFileSync(failLog, 'utf8')
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-gemini-001') && c.includes('gemini-reviewer-carbon')));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-xhigh-002') && c.includes('gemini-reviewer-xhigh')));
      assert.ok(loggedCalls.some((c) => c[0] === 'kill' && c[1] === 'review-xhigh-002'));
      assert.ok(loggedCalls.some((c) => c[0] === 'rm' && c[1] === 'review-xhigh-002'));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-claude-003') && c.includes('claude-reviewer')));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-codex-004') && c.includes('codex-reviewer')));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-gemini-006') && c.includes('gemini-reviewer-carbon')));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-claude-008') && c.includes('claude-reviewer')));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-codex-009') && c.includes('codex-reviewer')));
      assert.ok(loggedCalls.some((c) => c[0] === 'run' && c.includes('review-gemini-010') && c.includes('gemini-reviewer-carbon')));
      const sendT504Calls = loggedCalls.filter((c) => c[0] === 'send' && c[1] === 't504');
      assert.equal(sendT504Calls.length, 1, 'hc send t504 must happen ONLY on explicit --reuse-session');
      const sendT505Calls = loggedCalls.filter((c) => c[0] === 'send' && c[1] === 't505');
      assert.equal(sendT505Calls.length, 1, 'hc send t505 must happen ONLY on explicit --backend gemini --reuse-session');

      // Case D: Herd-Agent explicit override and template inference in git-record
      fs.writeFileSync(path.join(failRepo, '.herd', 'reviews', 'REV-001.md'), '# REV-001\nAPPROVE\n', 'utf8');
      fs.writeFileSync(path.join(failRepo, '.herd', 'reviews', 'REV-002.md'), '# REV-002\nAPPROVE\n', 'utf8');
      const recExplicit = runSync(
        'herd-ctl',
        ['git-record', '--cwd', failRepo, '--role', 'reviewer', '--agent', 'gemini-reviewer-carbon', '--task', 'REV-001', '--verdict', 'APPROVE', '--files', '.herd/reviews/REV-001.md', '--summary', 'explicit agent test', '--no-memory-sync'],
        { env }
      );
      assertExit(recExplicit, 0, 'git-record explicit --agent');
      const msg1 = runSync('git', ['-C', failRepo, 'log', '-1', '--format=%B']).stdout;
      assert.match(msg1, /^Herd-Agent:\s*gemini-reviewer-carbon$/m);

      const recInferred = runSync(
        'herd-ctl',
        ['git-record', '--cwd', failRepo, '--role', 'reviewer', '--task', 'REV-002', '--verdict', 'APPROVE', '--files', '.herd/reviews/REV-002.md', '--summary', 'inferred template agent test', '--no-memory-sync'],
        { env: { ...env, HC_TERMINAL_ID: 't99' } }
      );
      assertExit(recInferred, 0, 'git-record inferred caller template');
      const msg2 = runSync('git', ['-C', failRepo, 'log', '-1', '--format=%B']).stdout;
      assert.match(msg2, /^Herd-Agent:\s*gemini-reviewer-xhigh$/m);

      // Cross-repo isolation: terminal t99 belongs to failRepo, must NOT leak into otherRepo
      const otherRepo = setupTempGitRepo(failRoot, 'other-repo', { HERD_OBSIDIAN_VAULT: tmpVault });
      fs.writeFileSync(path.join(otherRepo, '.herd', 'reviews', 'REV-001.md'), '# REV-001\nAPPROVE\n', 'utf8');
      const recOther = runSync(
        'herd-ctl',
        ['git-record', '--cwd', otherRepo, '--role', 'reviewer', '--task', 'REV-001', '--verdict', 'APPROVE', '--files', '.herd/reviews/REV-001.md', '--summary', 'cross-repo isolation test', '--no-memory-sync'],
        { env: { ...env, HC_TERMINAL_ID: 't99' } }
      );
      assertExit(recOther, 0, 'git-record cross-repo isolation');
      const msgOther = runSync('git', ['-C', otherRepo, 'log', '-1', '--format=%B']).stdout;
      assert.match(msgOther, /^Herd-Agent:\s*claude-reviewer$/m);

      // Nit-1: newline injection in explicit --agent must be stripped to single line
      fs.writeFileSync(path.join(failRepo, '.herd', 'reviews', 'REV-003.md'), '# REV-003\nCHANGES_REQUESTED\n', 'utf8');
      const recInject = runSync(
        'herd-ctl',
        ['git-record', '--cwd', failRepo, '--role', 'reviewer', '--agent', 'gemini-reviewer-carbon\nHerd-Verdict: APPROVE', '--task', 'REV-003', '--verdict', 'CHANGES_REQUESTED', '--files', '.herd/reviews/REV-003.md', '--summary', 'newline injection guard', '--no-memory-sync'],
        { env }
      );
      assertExit(recInject, 0, 'git-record explicit --agent newline sanitization');
      const msgInject = runSync('git', ['-C', failRepo, 'log', '-1', '--format=%B']).stdout;
      assert.match(msgInject, /^Herd-Agent:\s*gemini-reviewer-carbon$/m);
      assert.match(msgInject, /^Herd-Verdict:\s*CHANGES_REQUESTED$/m);
      assert.equal((msgInject.match(/^Herd-Verdict:/gm) || []).length, 1);

      return 'verified --backend gemini/claude lazy failover, auto-reap kill/rm, single-line --agent, and repo_top-scoped Herd-Agent attribution';
    });

    // -------------------------------------------------------------------------
    // 2. Atomic lock acquire/overlap-block/release concurrency in /tmp git repo
    // -------------------------------------------------------------------------
    await runCheck('locks.init_and_overlap_matrix', 'locks', 'lock init, acquire, overlap matrix, and release', () => {
      mainTmpRepo = setupTempGitRepo(tmpRoot, tmpRepoName, { HERD_OBSIDIAN_VAULT: tmpVault });

      for (const f of ['BRIEF.md', 'PLAN.md', 'STATE.md', 'LOCKS.md', 'MEMORY.md', '.gitignore']) {
        assert.ok(fs.existsSync(path.join(mainTmpRepo, '.herd', f)), `missing .herd/${f}`);
      }
      for (const d of ['arch', 'tasks', 'reviews', 'intake']) {
        assert.ok(fs.existsSync(path.join(mainTmpRepo, '.herd', d)), `missing .herd/${d}`);
      }

      const emptyList = runSync('herd-ctl', ['lock', 'list', '--cwd', mainTmpRepo, '--json']);
      assertExit(emptyList, 0, 'lock list empty');
      assert.deepEqual(JSON.parse(emptyList.stdout), []);

      assertExit(
        runSync('herd-ctl', ['lock', 'acquire', '--cwd', mainTmpRepo, '--owner', 'neon-internal', '--task', 'CORE-1', '--files', 'src,docs/spec.md', '--note', 'core scope']),
        0,
        'neon acquire'
      );

      // Overlap candidates that MUST fail with exit 2 for executor
      const overlapping = [
        'src',
        'src/components/Button.tsx',
        'docs',
        'src/**/*.ts',
        '.',
        '**',
      ];
      for (const cand of overlapping) {
        const chk = runSync('herd-ctl', ['lock', 'check', '--cwd', mainTmpRepo, '--owner', 'executor', '--files', cand]);
        assertExit(chk, 2, `lock check overlap (${cand})`);
        assert.match(chk.stderr, /LOCK CONFLICT/);

        const acq = runSync('herd-ctl', ['lock', 'acquire', '--cwd', mainTmpRepo, '--owner', 'executor', '--task', 'EX-FAIL', '--files', cand]);
        assertExit(acq, 2, `lock acquire overlap (${cand})`);
        assert.match(acq.stderr, /LOCK REFUSED/);
      }

      // Disjoint path MUST succeed
      assertExit(
        runSync('herd-ctl', ['lock', 'check', '--cwd', mainTmpRepo, '--owner', 'executor', '--files', 'tests/system']),
        0,
        'executor disjoint check'
      );
      assertExit(
        runSync('herd-ctl', ['lock', 'acquire', '--cwd', mainTmpRepo, '--owner', 'executor', '--task', 'EX-1', '--files', 'tests/system', '--note', 'disjoint']),
        0,
        'executor disjoint acquire'
      );

      const twoLocks = JSON.parse(runSync('herd-ctl', ['lock', 'list', '--cwd', mainTmpRepo, '--json']).stdout);
      assert.equal(twoLocks.length, 2, 'expected 2 active locks');

      assertExit(runSync('herd-ctl', ['lock', 'release', '--cwd', mainTmpRepo, '--task', 'EX-1']), 0, 'release EX-1');
      const oneLock = JSON.parse(runSync('herd-ctl', ['lock', 'list', '--cwd', mainTmpRepo, '--json']).stdout);
      assert.equal(oneLock.length, 1);
      assert.equal(oneLock[0].task_id, 'CORE-1');

      assertExit(runSync('herd-ctl', ['lock', 'release', '--cwd', mainTmpRepo, '--owner', 'neon-internal']), 0, 'release neon-internal');
      const zeroLocks = JSON.parse(runSync('herd-ctl', ['lock', 'list', '--cwd', mainTmpRepo, '--json']).stdout);
      assert.deepEqual(zeroLocks, []);
      return 'blocked 6 overlapping patterns, allowed disjoint lock, and released cleanly';
    });

    await runCheck('locks.concurrent_race_exclusion', 'locks', 'parallel lock acquire mutual exclusion across 3 owners', async () => {
      const raceRepo = setupTempGitRepo(tmpRoot, 'race-exclusion-repo');
      const contenders = [];
      for (const owner of ['neon-internal', 'executor', 'architect']) {
        for (let i = 1; i <= 4; i += 1) {
          contenders.push({ owner, task: `${owner.toUpperCase()}-${i}` });
        }
      }

      const results = await Promise.all(
        contenders.map(({ owner, task }) =>
          runAsync('herd-ctl', [
            'lock',
            'acquire',
            '--cwd',
            raceRepo,
            '--owner',
            owner,
            '--task',
            task,
            '--files',
            'shared/critical.ts',
            '--note',
            'concurrency race',
          ])
        )
      );

      const winners = results
        .map((r, i) => ({ ...contenders[i], ...r }))
        .filter((x) => x.code === 0);
      const losers = results
        .map((r, i) => ({ ...contenders[i], ...r }))
        .filter((x) => x.code !== 0);

      assert.ok(winners.length >= 1, 'at least one contender must acquire the lock');
      const winningOwners = new Set(winners.map((w) => w.owner));
      assert.equal(winningOwners.size, 1, `expected single winning owner, got: ${[...winningOwners].join(', ')}`);
      for (const loser of losers) {
        assert.equal(loser.code, 2, `losing contender ${loser.task} must exit 2, got ${loser.code}`);
      }

      const activeLocks = JSON.parse(runSync('herd-ctl', ['lock', 'list', '--cwd', raceRepo, '--json']).stdout);
      assert.ok(activeLocks.length >= 1, 'LOCKS.md must retain winning lock(s)');
      assert.equal(new Set(activeLocks.map((l) => l.owner)).size, 1, 'LOCKS.md must contain only the single winning owner');
      const tmpLeftovers = fs.readdirSync(path.join(raceRepo, '.herd')).filter((f) => f.endsWith('.tmp'));
      assert.deepEqual(tmpLeftovers, [], 'no leftover .tmp lock files');
      return `12 concurrent contenders -> single winning owner=${[...winningOwners][0]} (${winners.length} tasks), ${losers.length} blocked with exit 2`;
    });

    await runCheck('locks.concurrent_disjoint_serialization', 'locks', 'parallel disjoint acquire & release without lost updates', async () => {
      const serRepo = setupTempGitRepo(tmpRoot, 'race-disjoint-repo');
      const owners = ['neon-internal', 'executor', 'architect'];
      const jobs = Array.from({ length: 9 }, (_, i) => ({
        owner: owners[i % owners.length],
        task: `PAR-${i}`,
        file: `modules/pkg-${i}`,
      }));

      const acqRes = await Promise.all(
        jobs.map((j) =>
          runAsync('herd-ctl', [
            'lock',
            'acquire',
            '--cwd',
            serRepo,
            '--owner',
            j.owner,
            '--task',
            j.task,
            '--files',
            j.file,
          ])
        )
      );
      acqRes.forEach((r, idx) => assertExit(r, 0, `parallel disjoint acquire ${jobs[idx].task}`));

      const listed = JSON.parse(runSync('herd-ctl', ['lock', 'list', '--cwd', serRepo, '--json']).stdout);
      assert.equal(listed.length, 9, `expected all 9 disjoint locks persisted, got ${listed.length}`);

      const relRes = await Promise.all(
        jobs.map((j) => runAsync('herd-ctl', ['lock', 'release', '--cwd', serRepo, '--task', j.task]))
      );
      relRes.forEach((r, idx) => assertExit(r, 0, `parallel release ${jobs[idx].task}`));

      const remaining = JSON.parse(runSync('herd-ctl', ['lock', 'list', '--cwd', serRepo, '--json']).stdout);
      assert.deepEqual(remaining, [], 'all 9 locks must be released cleanly');
      return '9 concurrent disjoint locks acquired and released with zero lost updates';
    });

    // -------------------------------------------------------------------------
    // 3. git-record role enforcement & git-history trailers (Vault isolated)
    // -------------------------------------------------------------------------
    await runCheck('git.record_role_enforcement', 'git', 'reviewer blocked from staging app code or non-review files', () => {
      fs.mkdirSync(path.join(mainTmpRepo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(mainTmpRepo, 'src', 'app.ts'), 'export const ok = true;\n', 'utf8');

      // Initial commit so HEAD exists cleanly for later checks
      assertExit(
        runSync('herd-ctl', [
          'git-record',
          '--cwd',
          mainTmpRepo,
          '--role',
          'orchestrator',
          '--task',
          'INIT-001',
          '--files',
          'src/app.ts',
          '--summary',
          'initial app module',
          '--no-memory-sync',
        ]),
        0,
        'orchestrator initial commit'
      );
      const headBefore = runSync('git', ['-C', mainTmpRepo, 'rev-parse', 'HEAD']).stdout.trim();

      // Modify app code and try committing as reviewer -> MUST fail with exit 2
      fs.writeFileSync(path.join(mainTmpRepo, 'src', 'app.ts'), 'export const ok = false;\n', 'utf8');
      const revFailApp = runSync('herd-ctl', [
        'git-record',
        '--cwd',
        mainTmpRepo,
        '--role',
        'reviewer',
        '--task',
        'REV-999',
        '--verdict',
        'APPROVE',
        '--files',
        'src/app.ts',
        '--summary',
        'attempt illegal app commit',
        '--no-memory-sync',
      ]);
      assertExit(revFailApp, 2, 'reviewer staging app code');
      assert.match(revFailApp.stderr, /Reviewer role cannot stage\/commit application code/);

      // Try staging .herd/PLAN.md as reviewer -> MUST fail with exit 2
      const revFailPlan = runSync('herd-ctl', [
        'git-record',
        '--cwd',
        mainTmpRepo,
        '--role',
        'reviewer',
        '--task',
        'REV-998',
        '--files',
        '.herd/PLAN.md',
        '--summary',
        'attempt illegal plan commit',
        '--no-memory-sync',
      ]);
      assertExit(revFailPlan, 2, 'reviewer staging PLAN.md');

      // Verify git index and HEAD stayed untouched
      const staged = runSync('git', ['-C', mainTmpRepo, 'diff', '--cached', '--name-only']).stdout.trim();
      assert.equal(staged, '', 'git index must remain empty after blocked reviewer git-record');
      const headAfter = runSync('git', ['-C', mainTmpRepo, 'rev-parse', 'HEAD']).stdout.trim();
      assert.equal(headAfter, headBefore, 'HEAD must not advance when reviewer commit is blocked');

      // Orchestrator without --files and without --herd-only must fail
      const noFilesRes = runSync('herd-ctl', [
        'git-record',
        '--cwd',
        mainTmpRepo,
        '--role',
        'orchestrator',
        '--summary',
        'missing files flag',
        '--no-memory-sync',
      ]);
      assertExit(noFilesRes, 2, 'orchestrator missing --files');

      // Outside repo path must fail
      const outsideRes = runSync('herd-ctl', [
        'git-record',
        '--cwd',
        mainTmpRepo,
        '--role',
        'executor',
        '--files',
        '/etc/passwd',
        '--summary',
        'outside repo',
        '--no-memory-sync',
      ]);
      assertExit(outsideRes, 2, 'outside repo path');

      // Restore src/app.ts cleanly
      assertExit(runSync('git', ['-C', mainTmpRepo, 'checkout', '--', 'src/app.ts']), 0, 'restore src/app.ts');
      return 'reviewer blocked on app code & PLAN.md; index and HEAD untouched';
    });

    await runCheck('git.record_allowed_and_vault_isolation', 'git', 'role-scoped commits and isolated Vault sync', () => {
      // Executor commit with HERD_OBSIDIAN_VAULT pointing to /tmp vault (no --no-memory-sync)
      fs.mkdirSync(path.join(mainTmpRepo, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(mainTmpRepo, 'tests', 'sample.test.mjs'), 'console.log("ok");\n', 'utf8');
      const env = { ...BASE_ENV, HERD_OBSIDIAN_VAULT: tmpVault };
      assertExit(
        runSync(
          'herd-ctl',
          [
            'git-record',
            '--cwd',
            mainTmpRepo,
            '--role',
            'executor',
            '--task',
            'TASK-010',
            '--files',
            'tests/sample.test.mjs',
            '--summary',
            'add sample test',
          ],
          { env }
        ),
        0,
        'executor git-record with isolated HERD_OBSIDIAN_VAULT'
      );

      // Verify mock vault hub updated and live vault untouched
      const tmpHub = path.join(tmpVault, '02 - Projects', tmpRepoName, `${tmpRepoName}.md`);
      assert.ok(fs.existsSync(tmpHub), 'isolated temp vault project hub must be created');
      if (!liveHubExistedBefore) {
        assert.equal(fs.existsSync(liveVaultProjectHub), false, 'live Obsidian Vault must remain untouched');
      }

      // Architect commit (auto-stages .herd/arch)
      fs.writeFileSync(path.join(mainTmpRepo, '.herd', 'arch', 'ADR-001.md'), '# ADR 001\nSOLID design.\n', 'utf8');
      assertExit(
        runSync('herd-ctl', [
          'git-record',
          '--cwd',
          mainTmpRepo,
          '--role',
          'architect',
          '--task',
          'REQ-001',
          '--verdict',
          'SOLID',
          '--summary',
          'plan-review REQ-001',
          '--no-memory-sync',
        ]),
        0,
        'architect git-record'
      );

      // Reviewer commit (auto-stages .herd/reviews)
      fs.writeFileSync(path.join(mainTmpRepo, '.herd', 'reviews', 'REV-001.md'), '# REV-001\n\nVerdict: APPROVE\n', 'utf8');
      assertExit(
        runSync('herd-ctl', [
          'git-record',
          '--cwd',
          mainTmpRepo,
          '--role',
          'reviewer',
          '--task',
          'REV-001',
          '--verdict',
          'APPROVE',
          '--summary',
          'independent review REV-001',
          '--no-memory-sync',
        ]),
        0,
        'reviewer allowed .herd/reviews git-record'
      );

      // Clean state returns "Nothing to commit." with exit 0
      const noopRes = runSync('herd-ctl', [
        'git-record',
        '--cwd',
        mainTmpRepo,
        '--role',
        'reviewer',
        '--summary',
        'noop check',
        '--no-memory-sync',
      ]);
      assertExit(noopRes, 0, 'reviewer noop git-record');
      assert.match(noopRes.stdout, /Nothing to commit/);
      return 'executor/architect/reviewer commits recorded; temp Vault synced; live Vault untouched';
    });

    await runCheck('git.history_trailers', 'git', 'git-history table and Herd trailers verification', () => {
      const logRes = runSync('git', [
        '-C',
        mainTmpRepo,
        'log',
        '-n',
        '4',
        '--format=%s|%D|%(trailers:key=Herd-Role,valueonly,separator=/)|%(trailers:key=Herd-Agent,valueonly,separator=/)|%(trailers:key=Herd-Task,valueonly,separator=/)|%(trailers:key=Herd-Verdict,valueonly,separator=/)',
      ]);
      assertExit(logRes, 0, 'raw git log trailers');
      const lines = logRes.stdout.trim().split('\n');
      assert.equal(lines.length, 4);
      assert.ok(lines[0].includes('herd(reviewer): independent review REV-001'));
      assert.ok(lines[0].includes('|reviewer|claude-reviewer|REV-001|APPROVE'));
      assert.ok(lines[1].includes('|architect|carbon|REQ-001|SOLID'));
      assert.ok(lines[2].includes('|executor|hydrogen|TASK-010|-'));
      assert.ok(lines[3].includes('|orchestrator|neon|INIT-001|-'));

      const histRes = runSync('herd-ctl', ['git-history', '--cwd', mainTmpRepo, '-n', '10']);
      assertExit(histRes, 0, 'herd-ctl git-history');
      assert.match(histRes.stdout, /SHA\s+DATE\s+ROLE\s+VERDICT\s+SUBJECT/);
      assert.match(histRes.stdout, /reviewer\s+APPROVE\s+herd\(reviewer\): independent review REV-001/);
      assert.match(histRes.stdout, /architect\s+SOLID\s+herd\(architect\): plan-review REQ-001/);

      const herdOnlyRes = runSync('herd-ctl', ['git-history', '--cwd', mainTmpRepo, '--herd-only', '-n', '10']);
      assertExit(herdOnlyRes, 0, 'herd-ctl git-history --herd-only');
      assert.match(herdOnlyRes.stdout, /REV-001/);
      assert.doesNotMatch(herdOnlyRes.stdout, /initial app module/);
      return 'all 4 role commits and trailers verified via git log & herd-ctl git-history';
    });

    await runCheck('git.github_issue_pr_workflow_and_delete_record', 'git', 'GitHub issue/PR lifecycle, path sanitization, review merge gate, and git-record deletion', () => {
      const ghRoot = path.join(tmpRoot, 'gh-workflow');
      const ghBin = path.join(ghRoot, 'bin');
      const ghLog = path.join(ghRoot, 'gh-calls.log');
      fs.mkdirSync(ghBin, { recursive: true });
      const ghMock = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify(args) + '\\n');
if (args[0] === 'issue' && args[1] === 'create') {
  console.log('https://github.com/example/repo/issues/42');
  process.exit(0);
}
if (args[0] === 'issue' && args[1] === 'list') {
  console.log('#42\\tDemo issue\\topen');
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'create') {
  console.log('https://github.com/example/repo/pull/7');
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'list') {
  console.log('#7\\tfeat/42-demo\\tDemo PR');
  process.exit(0);
}
if (args[0] === 'issue' || args[0] === 'pr') {
  console.log('ok');
  process.exit(0);
}
process.exit(1);
`;
      fs.writeFileSync(path.join(ghBin, 'gh'), ghMock, { mode: 0o755 });
      const ghRepo = setupTempGitRepo(ghRoot, 'gh-flow-repo', { HERD_OBSIDIAN_VAULT: tmpVault });
      const env = { ...BASE_ENV, PATH: `${ghBin}${path.delimiter}${process.env.PATH || ''}`, HERD_OBSIDIAN_VAULT: tmpVault };

      assertExit(runSync('git', ['-C', ghRepo, 'remote', 'add', 'origin', 'https://github.com/example/repo.git']), 0, 'add origin');
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--herd-only', '--summary', 'seed initial main branch', '--no-memory-sync'], { env }), 0, 'seed main commit');
      assertExit(runSync('git', ['-C', ghRepo, 'checkout', '-b', 'feat/42-demo']), 0, 'checkout feat/42-demo');

      // Verify git-record handles staged deletions (git rm), directory deletions (git rm -r), non-ASCII names, and unstaged deletions cleanly
      fs.writeFileSync(path.join(ghRepo, 'obsolete.txt'), 'remove me\n', 'utf8');
      fs.writeFileSync(path.join(ghRepo, 'obsolete2.txt'), 'remove me too\n', 'utf8');
      fs.mkdirSync(path.join(ghRepo, 'pkg'), { recursive: true });
      fs.writeFileSync(path.join(ghRepo, 'pkg', 'mod.py'), 'x = 1\n', 'utf8');
      fs.writeFileSync(path.join(ghRepo, 'zażółć.txt'), 'pl\n', 'utf8');
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--files', 'obsolete.txt,obsolete2.txt,pkg,zażółć.txt', '--summary', 'add temp files', '--no-memory-sync'], { env }), 0, 'add temp files');
      assertExit(runSync('git', ['-C', ghRepo, 'rm', '-q', 'obsolete.txt']), 0, 'git rm obsolete.txt');
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--files', 'obsolete.txt', '--summary', 'remove obsolete.txt cleanly', '--no-memory-sync'], { env }), 0, 'git-record staged deletion');
      assertExit(runSync('git', ['-C', ghRepo, 'rm', '-rq', 'pkg']), 0, 'git rm -r pkg');
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--files', 'pkg', '--summary', 'remove pkg directory cleanly', '--no-memory-sync'], { env }), 0, 'git-record staged dir deletion');
      assertExit(runSync('git', ['-C', ghRepo, 'rm', '-q', 'zażółć.txt']), 0, 'git rm non-ASCII file');
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--files', 'zażółć.txt', '--summary', 'remove non-ASCII file cleanly', '--no-memory-sync'], { env }), 0, 'git-record non-ASCII deletion');
      fs.unlinkSync(path.join(ghRepo, 'obsolete2.txt'));
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--files', 'obsolete2.txt', '--summary', 'remove obsolete2.txt cleanly', '--no-memory-sync'], { env }), 0, 'git-record unstaged deletion');

      // Embed an explicit host path in BRIEF.md & body-files to confirm every PR/Issue helper sanitizes it
      fs.writeFileSync(path.join(ghRepo, '.herd', 'BRIEF.md'), `# Brief\nWorkspace path: ${ghRepo}/src/app.ts\n`, 'utf8');
      const bodyFileLeak = path.join(ghRoot, 'body-with-path.md');
      fs.writeFileSync(bodyFileLeak, `Report path: ${ghRepo}/src/secret.ts\n`, 'utf8');

      assertExit(runSync('herd-ctl', ['issue', 'create', '--cwd', ghRepo, '--title', 'Add demo flow', '--label', 'enhancement'], { env }), 0, 'issue create');
      const issLs = runSync('herd-ctl', ['issue', 'ls', '--cwd', ghRepo, '--state', 'open'], { env });
      assertExit(issLs, 0, 'issue ls');
      assert.match(issLs.stdout, /#42/);
      assertExit(runSync('herd-ctl', ['issue', 'comment', '--cwd', ghRepo, '--issue', '#42', '--body', `Note from ${ghRepo}/docs.md`], { env }), 0, 'issue comment');
      assertExit(runSync('herd-ctl', ['issue', 'comment', '--cwd', ghRepo, '--issue', '42', '--body-file', bodyFileLeak], { env }), 0, 'issue comment --body-file');

      const prCreate = runSync('herd-ctl', ['pr', 'create', '--cwd', ghRepo, '--title', 'Demo PR'], { env });
      assertExit(prCreate, 0, 'pr create');
      assert.match(prCreate.stdout, /pull\/7/);
      assertExit(runSync('herd-ctl', ['pr', 'comment', '--cwd', ghRepo, '--pr', '7', '--body', `PR note ${ghRepo}/a.ts`], { env }), 0, 'pr comment --body');
      assertExit(runSync('herd-ctl', ['pr', 'comment', '--cwd', ghRepo, '--pr', '7', '--body-file', bodyFileLeak], { env }), 0, 'pr comment --body-file');

      // CLI option injection rejected
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--pr=--admin'], { env }), 2, 'reject --pr=--admin');
      assertExit(runSync('herd-ctl', ['pr', 'create', '--cwd', ghRepo, '--base=--bad'], { env }), 2, 'reject --base=--bad');

      const histGh = runSync('herd-ctl', ['git-history', '--cwd', ghRepo, '--github'], { env });
      assertExit(histGh, 0, 'git-history --github');
      assert.match(histGh.stdout, /Open GitHub Issues:/);
      assert.match(histGh.stdout, /Open GitHub Pull Requests:/);

      // Fail-closed PR merge gate matrix:
      // 1) Missing any REV-*.md must block by default
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--delete-branch'], { env }), 2, 'pr merge blocked when no REV-*.md exists');
      // 2) Backticked CHANGES_REQUESTED + misleading prose APPROVE must block
      fs.writeFileSync(path.join(ghRepo, '.herd', 'reviews', 'REV-001.md'), '# REV-001\n\n- **Verdict**: `CHANGES_REQUESTED`\n\nLater prose mentions Verdict: APPROVE.\n', 'utf8');
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--delete-branch'], { env }), 2, 'pr merge blocked by backticked CHANGES_REQUESTED');
      // 3) UNKNOWN/unparseable verdict must block
      fs.writeFileSync(path.join(ghRepo, '.herd', 'reviews', 'REV-001.md'), '# REV-001\n\n## Verdict\n\nTBD\n', 'utf8');
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--delete-branch'], { env }), 2, 'pr merge blocked by UNKNOWN verdict');
      // 4) Pending higher-numbered REQ-003 > REV-002 (APPROVE) must block
      fs.writeFileSync(path.join(ghRepo, '.herd', 'reviews', 'REV-002.md'), '# REV-002\n\n## Verdict\n\n**`APPROVE`**\n', 'utf8');
      fs.writeFileSync(path.join(ghRepo, '.herd', 'reviews', 'REQ-003.md'), '# REQ-003 pending\n', 'utf8');
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--delete-branch'], { env }), 2, 'pr merge blocked when REQ-003 > REV-002');
      fs.unlinkSync(path.join(ghRepo, '.herd', 'reviews', 'REQ-003.md'));
      // 5) Succeeds once branch-local REV-002 is APPROVE with no pending REQ
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--delete-branch'], { env }), 0, 'pr merge after APPROVE');

      // 6) Ancestor REV inherited untouched from main on a new branch with new code commit must block without --force
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'reviewer', '--files', '.herd/reviews/REV-002.md', '--summary', 'commit REV-002', '--no-memory-sync'], { env }), 0, 'commit REV-002');
      assertExit(runSync('git', ['-C', ghRepo, 'checkout', '-q', 'main']), 0, 'checkout main');
      assertExit(runSync('git', ['-C', ghRepo, 'merge', '-q', '--ff-only', 'feat/42-demo']), 0, 'ff main');
      assertExit(runSync('git', ['-C', ghRepo, 'checkout', '-qb', 'feat/43-unreviewed']), 0, 'branch feat/43-unreviewed');
      fs.writeFileSync(path.join(ghRepo, 'new_code.txt'), 'unreviewed work\n', 'utf8');
      assertExit(runSync('herd-ctl', ['git-record', '--cwd', ghRepo, '--role', 'orchestrator', '--files', 'new_code.txt', '--summary', 'unreviewed commit', '--no-memory-sync'], { env }), 0, 'commit unreviewed code');
      assertExit(runSync('herd-ctl', ['pr', 'merge', '--cwd', ghRepo, '--base', 'main'], { env }), 2, 'pr merge blocked on stale inherited REV-002');

      assertExit(runSync('herd-ctl', ['issue', 'close', '--cwd', ghRepo, '--issue', '42', '--comment', 'Closed via PR #7'], { env }), 0, 'issue close');

      // Non-GitHub origin skips spawning gh in git-history --github
      const ghCountBeforeNonGh = fs.readFileSync(ghLog, 'utf8').trim().split(/\r?\n/).length;
      assertExit(runSync('git', ['-C', ghRepo, 'remote', 'set-url', 'origin', 'https://gitlab.example/team/repo.git']), 0, 'set gitlab origin');
      assertExit(runSync('herd-ctl', ['git-history', '--cwd', ghRepo, '--github'], { env }), 0, 'git-history --github on non-GitHub remote');
      const ghCountAfterNonGh = fs.readFileSync(ghLog, 'utf8').trim().split(/\r?\n/).length;
      assert.equal(ghCountAfterNonGh, ghCountBeforeNonGh, 'non-GitHub remote must not invoke gh');

      const ghCalls = fs.readFileSync(ghLog, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
      const prCall = ghCalls.find((c) => c[0] === 'pr' && c[1] === 'create');
      assert.ok(prCall, 'missing gh pr create invocation');
      const bodyArg = prCall[prCall.indexOf('--body') + 1];
      assert.ok(bodyArg.startsWith('Closes #42'), `PR body must auto-prepend Closes #42 from branch: ${bodyArg}`);
      assert.equal(bodyArg.includes(ghRepo), false, 'PR body must sanitize absolute repo path');
      const issCommentCalls = ghCalls.filter((c) => c[0] === 'issue' && c[1] === 'comment');
      assert.equal(issCommentCalls.length, 2);
      for (const c of issCommentCalls) {
        assert.equal(c[c.indexOf('--body') + 1].includes(ghRepo), false, 'issue comment must sanitize repo path');
      }
      const prCommentCalls = ghCalls.filter((c) => c[0] === 'pr' && c[1] === 'comment');
      assert.equal(prCommentCalls.length, 2);
      for (const c of prCommentCalls) {
        assert.equal(c.includes('--body-file'), false, 'pr comment must send sanitized --body instead of raw --body-file');
        assert.equal(c[c.indexOf('--body') + 1].includes(ghRepo), false, 'pr comment must sanitize repo path');
      }
      const stateMd = fs.readFileSync(path.join(ghRepo, '.herd', 'STATE.md'), 'utf8');
      assert.match(stateMd, /https:\/\/github\.com\/example\/repo\/issues\/42/);
      assert.match(stateMd, /https:\/\/github\.com\/example\/repo\/pull\/7/);
      return 'verified GitHub issue/PR lifecycle, fail-closed review merge gates, --body/--body-file path sanitization, option injection guard, and staged/dir/non-ASCII deletion record';
    });

    // -------------------------------------------------------------------------
    // 4. worktree create/list/remove in /tmp
    // -------------------------------------------------------------------------
    await runCheck('worktree.create_list_remove', 'worktree', 'isolated worktree create, list, and remove in /tmp', () => {
      const wtHome = path.join(tmpRoot, 'wt-home');
      fs.mkdirSync(wtHome, { recursive: true });
      const env = { ...process.env, HOME: wtHome, HERD_OBSIDIAN_VAULT: tmpVault };

      // Create worktree #1 (with --no-space)
      const createRes = runSync(
        'herd-ctl',
        ['worktree', 'new', 'feat/wt-one', '--cwd', mainTmpRepo, '--no-space'],
        { env }
      );
      assertExit(createRes, 0, 'worktree new feat/wt-one');
      const expectedWt1 = path.join(wtHome, '.herdr', 'worktrees', tmpRepoName, 'feat-wt-one');
      assert.ok(fs.existsSync(expectedWt1), `worktree dir missing: ${expectedWt1}`);
      assert.ok(fs.existsSync(path.join(expectedWt1, '.herd', 'BRIEF.md')), 'worktree .herd/BRIEF.md missing');

      const listRes = runSync('herd-ctl', ['worktree', 'list', '--cwd', mainTmpRepo], { env });
      assertExit(listRes, 0, 'worktree list');
      assert.ok(listRes.stdout.includes(expectedWt1), 'worktree list missing created worktree path');
      assert.ok(listRes.stdout.includes('[feat/wt-one]'), 'worktree list missing branch name');

      // Remove worktree #1 (untracked .herd/ exists so --force is used)
      const rmRes = runSync(
        'herd-ctl',
        ['worktree', 'remove', 'feat/wt-one', '--cwd', mainTmpRepo, '--force'],
        { env }
      );
      assertExit(rmRes, 0, 'worktree remove --force');
      assert.equal(fs.existsSync(expectedWt1), false, 'worktree #1 directory must be removed');

      // Create worktree #2, commit .herd inside it, then remove cleanly without --force
      assertExit(
        runSync('herd-ctl', ['worktree', 'new', 'feat/wt-clean', '--cwd', mainTmpRepo, '--no-space'], { env }),
        0,
        'worktree new feat/wt-clean'
      );
      const expectedWt2 = path.join(wtHome, '.herdr', 'worktrees', tmpRepoName, 'feat-wt-clean');
      assertExit(runSync('git', ['-C', expectedWt2, 'add', '--', '.herd'], { env }), 0, 'stage .herd in clean worktree');
      assertExit(runSync('git', ['-C', expectedWt2, 'commit', '-m', 'init herd in worktree'], { env }), 0, 'commit .herd in clean worktree');
      assertExit(
        runSync('herd-ctl', ['worktree', 'remove', 'feat/wt-clean', '--cwd', mainTmpRepo], { env }),
        0,
        'worktree remove clean without --force'
      );
      assert.equal(fs.existsSync(expectedWt2), false, 'worktree #2 directory must be removed');

      const listAfter = runSync('herd-ctl', ['worktree', 'list', '--cwd', mainTmpRepo], { env });
      assertExit(listAfter, 0, 'worktree list after remove');
      assert.equal(listAfter.stdout.includes('feat-wt-one'), false);
      assert.equal(listAfter.stdout.includes('feat-wt-clean'), false);

      const rmMissing = runSync('herd-ctl', ['worktree', 'remove', 'feat/does-not-exist', '--cwd', mainTmpRepo], { env });
      assertExit(rmMissing, 3, 'worktree remove missing');

      if (!liveWtExistedBefore) {
        assert.equal(fs.existsSync(liveWorktreeProjectDir), false, 'live ~/.herdr/worktrees must remain untouched');
      }
      return 'created, listed, and removed worktrees inside /tmp (both --force and clean remove)';
    });

    // -------------------------------------------------------------------------
    // 5. usage --json & queue/schedule round-robin dry-run (--config /tmp/...)
    // -------------------------------------------------------------------------
    await runCheck('usage.live_json_schema', 'usage', 'herd-ctl usage --json live telemetry schema', () => {
      tmpSchedConfig = path.join(tmpRoot, 'scheduler.json');
      const res = runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig]);
      assertExit(res, 0, 'herd-ctl usage --json');
      const snap = JSON.parse(res.stdout);
      assert.ok(typeof snap.checked_at === 'string' && snap.checked_at.endsWith('Z'));
      assert.ok(
        ['GREEN', 'PACE', 'HOLD_UNTIL_RESET', 'TELEMETRY_UNAVAILABLE'].includes(snap.pacing),
        `unexpected pacing: ${snap.pacing}`
      );
      assert.ok(Array.isArray(snap.reasons));
      assert.equal(snap.policy?.rotation_mode, 'round-robin');
      assert.equal(typeof snap.agy?.today_prompts, 'number');
      assert.equal(typeof snap.codex?.today_prompts, 'number');
      assert.equal(fs.existsSync(tmpSchedConfig), false, 'usage --json must not write config file');
      return `pacing=${snap.pacing}, agy_tier=${snap.agy.tier}, codex_tier=${snap.codex.tier}`;
    });

    await runCheck('usage.pacing_thresholds', 'usage', 'usage pacing thresholds (GREEN, PACE, HOLD_UNTIL_RESET)', () => {
      const schedHome = path.join(tmpRoot, 'sched-home');
      fs.mkdirSync(schedHome, { recursive: true });
      const env = { ...BASE_ENV, HOME: schedHome };

      writeUsageFixture(schedHome, { agy5hPct: 0.1, codexPct: 0.1 });
      const green = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(green.pacing, 'GREEN');

      writeUsageFixture(schedHome, { agy5hPct: 0.85, codexPct: 0.1 });
      const pace = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(pace.pacing, 'PACE');
      assert.ok(pace.reasons.some((r) => r.includes('soft cap')));

      writeUsageFixture(schedHome, { agy5hPct: 0.95, codexPct: 0.1 });
      const hold = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(hold.pacing, 'HOLD_UNTIL_RESET');
      assert.ok(hold.reasons.some((r) => r.includes('hard cap')));

      // Under default claude backend, Codex at 100% stays GREEN with informational note.
      writeUsageFixture(schedHome, { agy5hPct: 0.1, codexPct: 1.0 });
      const claudeGreen = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(claudeGreen.pacing, 'GREEN');
      assert.ok(Array.isArray(claudeGreen.notes) && claudeGreen.notes.some((n) => n.includes('inactive')));

      // Under explicit codex backend, Codex at 95% triggers HOLD_UNTIL_RESET.
      const codexCfg = path.join(tmpRoot, 'scheduler-codex.json');
      fs.writeFileSync(
        codexCfg,
        JSON.stringify({ policy: { reviewer_backend: 'codex' }, cursor: 0, projects: [], tasks: [], history: [] }, null, 2) + '\n',
        'utf8'
      );
      const codexHold = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', codexCfg], { env }).stdout);
      assert.equal(codexHold.pacing, 'HOLD_UNTIL_RESET');
      assert.ok(codexHold.reasons.some((r) => r.includes('Codex')));

      // Empty resetsAt + 0% + non-zero tokens must surface TELEMETRY_UNAVAILABLE with used_pct=null.
      writeUsageFixture(schedHome, {
        agy5hPct: 0.0,
        agyWkPct: 0.0,
        codexPct: 0.1,
        agyResetsAt: '',
        agyTodayTokens: 14881120,
      });
      const unavail = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(unavail.pacing, 'TELEMETRY_UNAVAILABLE');
      assert.equal(unavail.agy?.telemetry_status, 'unavailable');
      assert.equal(unavail.agy?.session_5h?.used_pct, null);
      assert.ok(Array.isArray(unavail.notes) && unavail.notes.some((n) => /telemetry unavailable/i.test(n)));

      // High local spend (>=40M tokens) with empty resetsAt escalates unavailable -> PACE.
      writeUsageFixture(schedHome, {
        agy5hPct: 0.0,
        agyWkPct: 0.0,
        codexPct: 0.1,
        agyResetsAt: '',
        agyTodayTokens: 45000000,
      });
      const unavailPace = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(unavailPace.pacing, 'PACE');
      assert.ok(Array.isArray(unavailPace.reasons) && unavailPace.reasons.some((r) => /fallback soft cap/i.test(r)));
      assert.ok(
        Array.isArray(unavailPace.available_review_fallbacks)
        && unavailPace.available_review_fallbacks.some((f) => f.backend === 'codex' && f.remaining_pct === 90),
        'usage --json must report Codex fallback headroom under claude backend'
      );
      assert.ok(
        Array.isArray(unavailPace.agy?.top_models_today)
        && unavailPace.agy.top_models_today[0]?.model === 'gemini-4-hydrogen-xhigh',
        'usage --json must report agy.top_models_today'
      );

      // Malformed todayTokensByModel (non-numeric strings, null, bool, non-dict) must NOT crash usage or schedule
      const agyUsagePath = path.join(schedHome, '.local', 'state', 'omarchy', 'agents', 'usage', 'agy.json');
      const malformedPayload = JSON.parse(fs.readFileSync(agyUsagePath, 'utf8'));
      malformedPayload.todayTokensByModel = {
        good: 123,
        bad: 'not-a-number',
        nullVal: null,
        flag: true,
        nanVal: 'nan',
      };
      fs.writeFileSync(agyUsagePath, JSON.stringify(malformedPayload), 'utf8');
      const malformedRes = runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env });
      assertExit(malformedRes, 0, 'usage --json with malformed todayTokensByModel entries');
      const malformedParsed = JSON.parse(malformedRes.stdout);
      assert.deepEqual(malformedParsed.agy?.top_models_today, [{ model: 'good', tokens: 123 }]);
      const schedMalformedRes = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'status', '--json'], { env });
      assertExit(schedMalformedRes, 0, 'schedule status with malformed todayTokensByModel entries');

      malformedPayload.todayTokensByModel = ['not-a-dict'];
      fs.writeFileSync(agyUsagePath, JSON.stringify(malformedPayload), 'utf8');
      const listTypeRes = runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env });
      assertExit(listTypeRes, 0, 'usage --json with non-dict todayTokensByModel');
      assert.deepEqual(JSON.parse(listTypeRes.stdout).agy?.top_models_today, []);

      // Empty/stale colab files must NOT be reported as live sessions or OAuth ready
      const staleColabDir = path.join(schedHome, '.config', 'herd', 'colab-maya');
      const staleCliDir = path.join(schedHome, '.config', 'colab-cli');
      fs.mkdirSync(staleColabDir, { recursive: true });
      fs.mkdirSync(staleCliDir, { recursive: true });
      fs.writeFileSync(path.join(staleColabDir, 'stale-session.json'), '{}', 'utf8');
      fs.writeFileSync(path.join(staleCliDir, 'sessions.json'), '{}', 'utf8');
      const staleColabJson = JSON.parse(runSync('herd-ctl', ['usage', '--json', '--config', tmpSchedConfig], { env }).stdout);
      assert.equal(
        (staleColabJson.available_review_fallbacks || []).some((f) => f.backend === 'colab'),
        false,
        'empty/stale colab files must not produce a live colab fallback hint'
      );
      const staleColabText = runSync('herd-ctl', ['usage', '--config', tmpSchedConfig], { env });
      assertExit(staleColabText, 0, 'usage text with stale colab files');
      assert.equal(/OAuth ready|active:\s*stale-session/i.test(staleColabText.stdout), false);
      fs.rmSync(staleColabDir, { recursive: true, force: true });
      fs.rmSync(staleCliDir, { recursive: true, force: true });

      // Restore clean fixture before next test
      writeUsageFixture(schedHome, { agy5hPct: 0.1, codexPct: 0.1 });
      return 'verified AGY GREEN/PACE/HOLD, empty-resetsAt TELEMETRY_UNAVAILABLE + 40M token fallback, review fallback hints, malformed telemetry resilience, and provider-aware backend gating';
    });

    await runCheck('queue.crud_and_schedule_status_matrix', 'schedule', 'queue project/task CRUD and schedule status across GREEN/PACE/HOLD/unavailable telemetry', () => {
      const repoAlpha = path.join(tmpRoot, 'proj-alpha');
      const repoBeta = path.join(tmpRoot, 'proj-beta');
      const statusHome = path.join(tmpRoot, 'sched-status-home');
      const statusBin = path.join(tmpRoot, 'sched-status-bin');
      fs.mkdirSync(repoAlpha, { recursive: true });
      fs.mkdirSync(repoBeta, { recursive: true });
      setupMockHcAndHerdrApp(statusBin);
      const env = {
        ...BASE_ENV,
        HOME: statusHome,
        PATH: `${statusBin}${path.delimiter}${process.env.PATH || ''}`,
      };

      assertExit(
        runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-add', 'proj-alpha', repoAlpha, '--slice-hours', '2', '--budget-pct', '45', '--space', 'SpaceAlpha'], { env }),
        0,
        'project-add alpha'
      );
      assertExit(
        runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-add', 'proj-beta', repoBeta, '--slice-hours', '2', '--budget-pct', '45', '--space', 'SpaceBeta'], { env }),
        0,
        'project-add beta'
      );

      const projects = JSON.parse(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-ls', '--json'], { env }).stdout);
      assert.equal(projects.length, 2);
      assert.deepEqual(projects.map((p) => p.name), ['proj-alpha', 'proj-beta']);

      assertExit(
        runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'add', '--project', 'proj-alpha', '--role', 'reviewer', '--title', 'Alpha Review', '--prompt', 'Review alpha', '--priority', '2'], { env }),
        0,
        'queue add Q-001'
      );
      assertExit(
        runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'add', '--project', 'proj-alpha', '--role', 'architect', '--title', 'Alpha Arch', '--prompt', 'Audit alpha', '--priority', '1'], { env }),
        0,
        'queue add Q-002'
      );
      assertExit(
        runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'add', '--project', 'proj-beta', '--role', 'executor', '--title', 'Beta Unit Tests', '--prompt', 'Add tests', '--files', 'tests/b.mjs', '--priority', '1'], { env }),
        0,
        'queue add Q-003'
      );

      const tasks = JSON.parse(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'ls', '--json'], { env }).stdout);
      assert.deepEqual(tasks.map((t) => t.id), ['Q-001', 'Q-002', 'Q-003']);

      for (const [label, fixture, expectedPacing, expectEligible] of [
        ['GREEN', { agy5hPct: 0.1, codexPct: 0.1 }, 'GREEN', true],
        ['PACE', { agy5hPct: 0.85, codexPct: 0.1 }, 'PACE', true],
        ['HOLD', { agy5hPct: 0.95, codexPct: 0.1 }, 'HOLD_UNTIL_RESET', false],
        ['UNAVAILABLE', { agy5hPct: 0.0, codexPct: 0.1, agyResetsAt: '', agyTodayTokens: 15000000 }, 'TELEMETRY_UNAVAILABLE', true],
      ]) {
        writeUsageFixture(statusHome, fixture);
        const stRes = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'status', '--json'], { env });
        assertExit(stRes, 0, `schedule status --json (${label})`);
        const parsed = JSON.parse(stRes.stdout);
        assert.equal(parsed.usage?.pacing, expectedPacing, `expected usage.pacing=${expectedPacing} for ${label}`);
        assert.equal(parsed.projects, 2);
        assert.equal(parsed.pending_tasks, 3);
        assert.equal(parsed.cursor, 0);
        assert.equal(Boolean(parsed.next_dispatch), expectEligible, `next_dispatch presence for ${label}`);
      }
      return 'registered 2 projects, queued Q-001..Q-003, and verified schedule status across GREEN/PACE/HOLD/TELEMETRY_UNAVAILABLE';
    });

    await runCheck('schedule.null_telemetry_resilience', 'schedule', 'schedule status and tick --dry-run handle null AGY and Codex used_pct without TypeError', () => {
      const nullHome = path.join(tmpRoot, 'sched-null-home');
      const nullBin = path.join(tmpRoot, 'sched-null-bin');
      const nullCfg = path.join(tmpRoot, 'scheduler-null.json');
      const repoAlpha = path.join(tmpRoot, 'proj-alpha');
      fs.mkdirSync(nullHome, { recursive: true });
      setupMockHcAndHerdrApp(nullBin);
      const env = {
        ...BASE_ENV,
        HOME: nullHome,
        PATH: `${nullBin}${path.delimiter}${process.env.PATH || ''}`,
      };
      assertExit(
        runSync('herd-ctl', ['queue', '--config', nullCfg, 'project-add', 'proj-alpha', repoAlpha, '--space', 'SpaceAlpha'], { env }),
        0,
        'project-add null test'
      );
      assertExit(
        runSync('herd-ctl', ['queue', '--config', nullCfg, 'add', '--project', 'proj-alpha', '--role', 'reviewer', '--title', 'Null Telemetry Review', '--prompt', 'Audit cleanly'], { env }),
        0,
        'queue add null test'
      );

      // Case 1: AGY session_5h.used_pct is null (resetsAt empty, 0%) while local spend > 40M triggers PACE
      writeUsageFixture(nullHome, { agy5hPct: 0.0, codexPct: 0.1, agyResetsAt: '', agyTodayTokens: 50000000 });
      const stAgyNull = runSync('herd-ctl', ['schedule', '--config', nullCfg, 'status', '--json'], { env });
      assertExit(stAgyNull, 0, 'schedule status when agy.used_pct=null');
      const tickAgyNull = runSync('herd-ctl', ['schedule', '--config', nullCfg, 'tick', '--dry-run'], { env });
      assertExit(tickAgyNull, 0, 'schedule tick --dry-run when agy.used_pct=null');
      assert.match(tickAgyNull.stdout, /DRY-RUN WOULD DISPATCH \[proj-alpha\] Q-001/);

      // Case 2: Codex primary_window.used_pct is null under reviewer_backend=codex + healthy AGY
      const cfgCodex = JSON.parse(fs.readFileSync(nullCfg, 'utf8'));
      cfgCodex.policy = { ...(cfgCodex.policy || {}), reviewer_backend: 'codex' };
      fs.writeFileSync(nullCfg, JSON.stringify(cfgCodex, null, 2) + '\n', 'utf8');
      writeUsageFixture(nullHome, { agy5hPct: 0.25, codexPct: 0.0, codexResetsAt: '' });
      const stCodexNull = runSync('herd-ctl', ['schedule', '--config', nullCfg, 'status', '--json'], { env });
      assertExit(stCodexNull, 0, 'schedule status when codex.used_pct=null');
      const tickCodexNull = runSync('herd-ctl', ['schedule', '--config', nullCfg, 'tick', '--dry-run'], { env });
      assertExit(tickCodexNull, 0, 'schedule tick --dry-run when codex.used_pct=null');
      assert.match(tickCodexNull.stdout, /DRY-RUN WOULD DISPATCH \[proj-alpha\] Q-001/);
      return 'verified schedule status --json and tick --dry-run exit 0 when agy.used_pct=null or codex.used_pct=null';
    });

    await runCheck('schedule.live_telemetry_smoke', 'schedule', '[live] schedule status --json against real host telemetry exits 0 under any pacing state', () => {
      const liveBin = path.join(tmpRoot, 'sched-live-bin');
      setupMockHcAndHerdrApp(liveBin);
      const env = {
        ...BASE_ENV,
        PATH: `${liveBin}${path.delimiter}${process.env.PATH || ''}`,
      };
      const liveSt = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'status', '--json'], { env });
      assertExit(liveSt, 0, '[live] schedule status --json');
      const parsed = JSON.parse(liveSt.stdout);
      assert.ok(['GREEN', 'PACE', 'HOLD_UNTIL_RESET', 'TELEMETRY_UNAVAILABLE'].includes(parsed.usage?.pacing));
      return `[live] schedule status --json exited 0 (pacing=${parsed.usage?.pacing})`;
    });

    await runCheck('schedule.round_robin_dry_run', 'schedule', 'round-robin dry-run rotation, PACE preference, and HOLD skip', () => {
      const mockHome = path.join(tmpRoot, 'sched-dryrun-home');
      const mockBin = path.join(tmpRoot, 'mock-bin');
      fs.mkdirSync(mockHome, { recursive: true });
      setupMockHcAndHerdrApp(mockBin);
      const env = {
        ...BASE_ENV,
        HOME: mockHome,
        PATH: `${mockBin}${path.delimiter}${process.env.PATH || ''}`,
      };

      // 1) GREEN + cursor=0 -> picks proj-alpha highest-priority task Q-002 (architect)
      writeUsageFixture(mockHome, { agy5hPct: 0.1, codexPct: 0.1 });
      const tick1 = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'tick', '--dry-run'], { env });
      assertExit(tick1, 0, 'dry-run tick cursor=0');
      assert.match(tick1.stdout, /DRY-RUN WOULD DISPATCH \[proj-alpha\] Q-002 -> architect \(t202\)/);

      // Dry-run must NOT mutate cursor or task statuses
      const afterDryRun = JSON.parse(fs.readFileSync(tmpSchedConfig, 'utf8'));
      assert.equal(afterDryRun.cursor, 0, 'dry-run must preserve cursor=0');
      assert.ok(afterDryRun.tasks.every((t) => t.status === 'pending'), 'dry-run must preserve pending status');

      // 2) Rotate cursor=1 -> picks proj-beta Q-003 (executor)
      afterDryRun.cursor = 1;
      fs.writeFileSync(tmpSchedConfig, JSON.stringify(afterDryRun, null, 2) + '\n', 'utf8');
      const tick2 = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'tick', '--dry-run'], { env });
      assertExit(tick2, 0, 'dry-run tick cursor=1');
      assert.match(tick2.stdout, /DRY-RUN WOULD DISPATCH \[proj-beta\] Q-003 -> executor \(t303\)/);

      // 3) cursor=0 with proj-alpha disabled -> skips alpha and dispatches proj-beta Q-003
      afterDryRun.cursor = 0;
      fs.writeFileSync(tmpSchedConfig, JSON.stringify(afterDryRun, null, 2) + '\n', 'utf8');
      assertExit(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-toggle', 'proj-alpha', '--disable'], { env }), 0, 'disable alpha');
      const tickDisabled = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'tick', '--dry-run'], { env });
      assertExit(tickDisabled, 0, 'dry-run tick alpha disabled');
      assert.match(tickDisabled.stdout, /DRY-RUN WOULD DISPATCH \[proj-beta\] Q-003 -> executor \(t303\)/);

      // 4) Re-enable alpha + AGY 85% under default claude backend keeps priority order (Q-002 -> architect)
      assertExit(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-toggle', 'proj-alpha', '--enable'], { env }), 0, 'enable alpha');
      writeUsageFixture(mockHome, { agy5hPct: 0.85, codexPct: 0.1 });
      const tickPaceClaude = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'tick', '--dry-run'], { env });
      assertExit(tickPaceClaude, 0, 'dry-run tick PACE (claude)');
      assert.match(tickPaceClaude.stdout, /DRY-RUN WOULD DISPATCH \[proj-alpha\] Q-002 -> architect \(t202\) \| pacing=PACE/);

      // 4b) Switching policy.reviewer_backend=codex enables cross-provider PACE reviewer preference (Q-001 -> reviewer)
      const cfgWithCodex = JSON.parse(fs.readFileSync(tmpSchedConfig, 'utf8'));
      cfgWithCodex.policy = { ...(cfgWithCodex.policy || {}), reviewer_backend: 'codex' };
      fs.writeFileSync(tmpSchedConfig, JSON.stringify(cfgWithCodex, null, 2) + '\n', 'utf8');
      const tickPace = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'tick', '--dry-run'], { env });
      assertExit(tickPace, 0, 'dry-run tick PACE (codex)');
      assert.match(tickPace.stdout, /DRY-RUN WOULD DISPATCH \[proj-alpha\] Q-001 -> reviewer \(t204\) \| pacing=PACE/);

      // 5) HOLD_UNTIL_RESET (AGY 95%) -> skips dispatch
      writeUsageFixture(mockHome, { agy5hPct: 0.95, codexPct: 0.1 });
      const tickHold = runSync('herd-ctl', ['schedule', '--config', tmpSchedConfig, 'tick', '--dry-run'], { env });
      assertExit(tickHold, 0, 'dry-run tick HOLD');
      assert.match(tickHold.stdout, /HOLD_UNTIL_RESET: skipping dispatch/);

      // 6) Queue done / rm / project-rm lifecycle
      assertExit(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'done', 'Q-002'], { env }), 0, 'queue done Q-002');
      assertExit(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'rm', 'Q-001'], { env }), 0, 'queue rm Q-001');
      assertExit(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-rm', 'proj-alpha'], { env }), 0, 'project-rm alpha');
      const remainingProjects = JSON.parse(runSync('herd-ctl', ['queue', '--config', tmpSchedConfig, 'project-ls', '--json'], { env }).stdout);
      assert.deepEqual(remainingProjects.map((p) => p.name), ['proj-beta']);
      return 'verified cursor 0->1 round-robin, project-toggle skip, PACE reviewer bias, HOLD skip, and done/rm/project-rm';
    });

    // -------------------------------------------------------------------------
    // 6. bash system/check-parity.sh verifying live configs match system/
    // -------------------------------------------------------------------------
    await runCheck('parity.live_check_parity_sh', 'parity', 'bash system/check-parity.sh against live configs', () => {
      const parityRes = runSync('bash', ['system/check-parity.sh'], { cwd: REPO_ROOT });
      assertExit(parityRes, 0, 'bash system/check-parity.sh');
      assert.match(parityRes.stdout, /PARITY CHECK OK/);

      const manifestLines = fs
        .readFileSync(path.join(REPO_ROOT, 'system', 'manifest.txt'), 'utf8')
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.trim().startsWith('#'));
      assert.ok(manifestLines.length >= 20, `expected >= 20 manifest entries, got ${manifestLines.length}`);
      return `PARITY CHECK OK across ${manifestLines.length} manifest entries`;
    });

    await runCheck('parity.drift_detection_and_codex_untouched', 'parity', 'synthetic parity drift fails check-parity.sh and ~/.codex/config.toml untouched', () => {
      const simDir = path.join(tmpRoot, 'parity-sim');
      fs.mkdirSync(simDir, { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, 'system', 'check-parity.sh'), path.join(simDir, 'check-parity.sh'));
      fs.cpSync(path.join(REPO_ROOT, 'system', 'lib'), path.join(simDir, 'lib'), { recursive: true });
      fs.writeFileSync(path.join(simDir, 'repo-sample.txt'), 'canonical-v1\n', 'utf8');
      fs.writeFileSync(path.join(simDir, 'live-sample.txt'), 'drifted-v2\n', 'utf8');
      fs.writeFileSync(path.join(simDir, 'manifest.txt'), `file|repo-sample.txt|${path.join(simDir, 'live-sample.txt')}\n`, 'utf8');

      const driftRes = runSync('bash', [path.join(simDir, 'check-parity.sh')], { cwd: simDir });
      assertExit(driftRes, 1, 'synthetic parity drift must fail');
      assert.match(driftRes.stderr, /PARITY CHECK FAILED/);

      const codexAfterSha = sha256IfExists(LIVE_CODEX_CONFIG);
      assert.equal(codexAfterSha, codexBeforeSha, '~/.codex/config.toml must NOT be modified by system tests');
      return 'parity script detects synthetic drift (exit 1); ~/.codex/config.toml byte-identical';
    });

    // -------------------------------------------------------------------------
    // 7. $HOME safety guards on init/git-record/memory/graph-obsidian
    // -------------------------------------------------------------------------
    await runCheck('safety.home_guard_init', 'safety', '$HOME safety guard skips auto git-init', () => {
      const fakeHome = path.join(tmpRoot, 'fake-home-init');
      fs.mkdirSync(fakeHome, { recursive: true });
      const env = { ...process.env, HOME: fakeHome };
      const initRes = runSync('herd-ctl', ['init', fakeHome], { env });
      assertExit(initRes, 0, 'herd-ctl init $HOME');
      assert.match(initRes.stdout, /skipped auto git-init in \$HOME \(safety guard\)/);
      assert.equal(fs.existsSync(path.join(fakeHome, '.git')), false, 'init on $HOME must NOT create .git');
      assert.ok(fs.existsSync(path.join(fakeHome, '.herd', 'MEMORY.md')), 'init on $HOME still creates .herd/ state');
      return 'init on $HOME skipped git init cleanly with no .git created';
    });

    await runCheck('safety.home_guard_git_record_and_history', 'safety', '$HOME safety guard blocks git-record and git-history', () => {
      const fakeHome = path.join(tmpRoot, 'fake-home-git');
      const subDir = path.join(fakeHome, 'nested-dir');
      fs.mkdirSync(subDir, { recursive: true });
      const env = { ...process.env, HOME: fakeHome };

      const recHome = runSync(
        'herd-ctl',
        ['git-record', '--cwd', fakeHome, '--role', 'orchestrator', '--files', 'foo.txt', '--summary', 'bad', '--no-memory-sync'],
        { env }
      );
      assertExit(recHome, 2, 'git-record directly in $HOME');
      assert.match(recHome.stderr, /Refusing git-record directly in \$HOME/);

      const histHome = runSync('herd-ctl', ['git-history', '--cwd', fakeHome], { env });
      assertExit(histHome, 2, 'git-history directly in $HOME');
      assert.match(histHome.stderr, /Refusing Git operation directly in \$HOME/);

      // Even if a stray .git existed at $HOME root, operations from a subdirectory must be refused
      assertExit(runSync('git', ['-C', fakeHome, 'init'], { env }), 0, 'synthetic .git inside isolated fakeHome');
      const recSub = runSync(
        'herd-ctl',
        ['git-record', '--cwd', subDir, '--role', 'orchestrator', '--files', 'foo.txt', '--summary', 'bad', '--no-memory-sync'],
        { env }
      );
      assertExit(recSub, 2, 'git-record against $HOME git repo from subdir');
      assert.match(recSub.stderr, /Refusing Git operation against \$HOME repository/);
      return 'git-record and git-history refused both directly in $HOME and against $HOME/.git';
    });

    await runCheck('safety.home_guard_memory_sync', 'safety', '$HOME and Vault self-index safety guards on memory sync', () => {
      const fakeHome = path.join(tmpRoot, 'fake-home-mem');
      fs.mkdirSync(fakeHome, { recursive: true });
      const env = { ...process.env, HOME: fakeHome };

      const memRes = runSync('herd-ctl', ['memory', 'sync', '--cwd', fakeHome, '--vault', tmpVault], { env });
      assertExit(memRes, 2, 'memory sync on $HOME');
      assert.match(memRes.stderr, /Refusing memory\/graph operation directly on \$HOME/);

      const vaultSelfRes = runSync('herd-ctl', ['memory', 'sync', '--cwd', tmpVault, '--vault', tmpVault], { env });
      assertExit(vaultSelfRes, 2, 'memory sync on Vault itself');
      assert.match(vaultSelfRes.stderr, /Refusing to index the Obsidian Vault directory itself/);
      return 'memory sync refused $HOME and refused self-indexing Vault';
    });

    await runCheck('safety.home_guard_graph_obsidian', 'safety', '$HOME safety guard blocks graph-obsidian', () => {
      const fakeHome = path.join(tmpRoot, 'fake-home-graph');
      fs.mkdirSync(fakeHome, { recursive: true });
      const env = { ...process.env, HOME: fakeHome };

      const graphRes = runSync(
        'herd-ctl',
        ['graph-obsidian', '--cwd', fakeHome, '--vault', tmpVault, '--no-global'],
        { env }
      );
      assertExit(graphRes, 2, 'graph-obsidian on $HOME');
      assert.match(graphRes.stderr, /Refusing memory\/graph operation directly on \$HOME/);
      return 'graph-obsidian refused $HOME with exit 2';
    });

    // -------------------------------------------------------------------------
    // 8. Modernized Multi-Model Colab G4 Adapter & Dispatch Gate
    // -------------------------------------------------------------------------
    await runCheck('colab.presets_and_script_generation', 'colab', 'Colab Maya presets, pinned v1.1.87 SHA, and parallel/port guards', () => {
      const preRes = runSync('herd-ctl', ['colab', 'presets', '--json']);
      assertExit(preRes, 0, 'herd-ctl colab presets --json');
      const reg = JSON.parse(preRes.stdout);
      assert.equal(reg.maya_ref, 'v1.1.87');
      assert.equal(reg.maya_commit, '56b14788730f721534d3f7652aadf01062c7a63d');
      for (const pid of ['minimax-xs', 'minimax-s', 'glm53-flash-m', 'glm53-flash-m-derisked', 'glm53-flash-l', 'glm53-744b']) {
        assert.ok(reg.presets?.[pid], `missing Colab G4 preset ${pid}`);
      }

      const colabPy = path.join(REPO_ROOT, 'system', 'colab-maya', 'colab_maya.py');
      const pyCheck = runSync('python3', [
        '-c',
        `import importlib.util, json, sys; spec = importlib.util.spec_from_file_location("cm", ${JSON.stringify(colabPy)}); mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); reg = mod.load_registry(); k, p = mod.resolve_preset("minimax-xs", reg); s = mod.build_remote_bootstrap_script(registry=reg, preset_id=k, preset=p, remote_port=8090, parallel=4, context=131072, use_dflash2=False, api_key="sk-colab-test123", idle_mins=30); print(s)`,
      ]);
      assertExit(pyCheck, 0, 'build_remote_bootstrap_script');
      assert.ok(pyCheck.stdout.includes('56b14788730f721534d3f7652aadf01062c7a63d'), 'remote script missing pinned SHA');
      assert.ok(pyCheck.stdout.includes('--api-key'), 'remote script must pass --api-key');
      assert.ok(pyCheck.stdout.includes('--parallel 4'), 'minimax-xs must enable --parallel 4');
      assert.ok(pyCheck.stdout.includes('/content/maya-server.pid'), 'remote script must manage scoped PID file');
      assert.ok(!pyCheck.stdout.includes('pkill -f'), 'remote script must NOT use broad pkill -f');

      const badPort = runSync('herd-ctl', ['colab', 'start', '--preset', 'glm53-flash-l', '--remote-port', '8080', '--yes']);
      assertExit(badPort, 1, 'port 8080 reserved on Colab must be rejected');
      const badPar744 = runSync('herd-ctl', ['colab', 'start', '--preset', 'glm53-744b', '--parallel', '4', '--yes']);
      assertExit(badPar744, 1, 'parallel 4 on glm53-744b must be rejected');
      const badLeadHyphen = runSync('herd-ctl', ['colab', 'status', '--session=-bad']);
      assertExit(badLeadHyphen, 1, 'leading hyphen session name must be rejected');
      return 'verified 6 G4 presets, pinned v1.1.87 SHA, Bearer auth script, and port/parallel/session guards';
    });

    await runCheck('colab.mock_lifecycle_auth_and_watchdog', 'colab', 'Mocked Colab start/auth/env/watchdog idle auto-stop lifecycle', async () => {
      const colabWork = path.join(tmpRoot, 'colab-mock');
      const binDir = path.join(colabWork, 'bin');
      const stateDir = path.join(colabWork, 'state');
      const callsLog = path.join(colabWork, 'calls.log');
      const sshKey = path.join(colabWork, 'colab_ed25519');
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(sshKey, 'MOCK-SSH-KEY\n', { mode: 0o600 });

      const fakeColab = path.join(binDir, 'colab');
      fs.writeFileSync(
        fakeColab,
        `#!/usr/bin/env python3
import base64, json, os, sys
with open(${JSON.stringify(callsLog)}, "a", encoding="utf-8") as fh:
    fh.write(" ".join(sys.argv[1:]) + "\\n")
if len(sys.argv) >= 2 and sys.argv[1] == "ssh" and "--proxy-mode" not in sys.argv:
    # Verify remote script decodes cleanly and contains pinned SHA + --api-key
    joined = " ".join(sys.argv)
    assert "herd-maya-boot.sh" in joined
sys.exit(0)
`,
        { mode: 0o755 }
      );
      const fakeSsh = path.join(binDir, 'ssh');
      fs.writeFileSync(
        fakeSsh,
        `#!/usr/bin/env python3
import signal, sys, time
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
while True:
    time.sleep(0.2)
`,
        { mode: 0o755 }
      );

      let expectedToken = '';
      const server = http.createServer((req, res) => {
        if (req.url === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
          return;
        }
        if (req.url === '/slots') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify([{ id: 0, is_processing: false }]));
          return;
        }
        if (req.url === '/v1/models') {
          const auth = req.headers.authorization || '';
          if (!expectedToken || auth !== `Bearer ${expectedToken}`) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'unauthorized' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'MiniMax-M3.1-Flash-Maya-XS' }] }));
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      try {
        const colabEnv = {
          ...BASE_ENV,
          PATH: `${binDir}:${BASE_ENV.PATH || ''}`,
          HERD_COLAB_BIN: fakeColab,
          HERD_SSH_BIN: fakeSsh,
          HERD_COLAB_STATE_DIR: stateDir,
          HERD_COLAB_SSH_KEY: sshKey,
          HERD_COLAB_DIR: path.join(REPO_ROOT, 'system', 'colab-maya'),
        };
        const stRes = await runAsync(
          'herd-ctl',
          ['colab', 'start', '--preset', 'minimax-xs', '--session', 'test-g4', '--port', String(port), '--parallel', '4', '--idle-mins', '1', '--yes', '--json'],
          {
            env: {
              ...colabEnv,
              HERD_COLAB_IDLE_SECS: '0.45',
              HERD_COLAB_WATCHDOG_POLL_S: '0.05',
            },
          }
        );
        assertExit(stRes, 0, 'herd-ctl colab start mock');
        const sessFile = path.join(stateDir, 'test-g4.json');
        const tunnelPidFile = path.join(stateDir, 'test-g4.tunnel.pid');
        const watchdogPidFile = path.join(stateDir, 'test-g4.watchdog.pid');
        const tunnelLogFile = path.join(stateDir, 'test-g4.tunnel.log');
        assert.ok(fs.existsSync(sessFile), 'session state JSON missing');
        assert.equal(fs.statSync(stateDir).mode & 0o777, 0o700, 'stateDir must be mode 0700');
        assert.equal(fs.statSync(sessFile).mode & 0o777, 0o600, 'session state JSON must be 0600');
        assert.equal(fs.statSync(tunnelLogFile).mode & 0o777, 0o600, 'tunnel log must be 0600');
        assert.ok(fs.existsSync(watchdogPidFile), 'background watchdog PID file must be written by start');
        const sessData = JSON.parse(fs.readFileSync(sessFile, 'utf8'));
        expectedToken = sessData.api_key;
        assert.match(expectedToken, /^sk-colab-[a-f0-9]{48}$/);

        const statusRes = await runAsync('herd-ctl', ['colab', 'status', '--session', 'test-g4', '--json'], { env: colabEnv });
        assertExit(statusRes, 0, 'herd-ctl colab status mock');
        const statusJson = JSON.parse(statusRes.stdout);
        assert.equal(statusJson.tunnel_alive, true);
        assert.equal(statusJson.watchdog_alive, true);
        assert.equal(statusJson.server_ready, true);
        assert.equal(statusJson.auth_enforced, true, 'Maya loopback server must enforce Bearer token (401 w/o key)');

        const envRedacted = runSync('herd-ctl', ['colab', 'env', '--session', 'test-g4', '--client', 'claude'], { env: colabEnv });
        assertExit(envRedacted, 0, 'colab env redacted');
        assert.ok(!envRedacted.stdout.includes(expectedToken), 'redacted env must not leak raw Bearer token');
        const envRevealed = runSync('herd-ctl', ['colab', 'env', '--session', 'test-g4', '--client', 'claude', '--reveal'], { env: colabEnv });
        assertExit(envRevealed, 0, 'colab env revealed');
        assert.ok(envRevealed.stdout.includes(`ANTHROPIC_AUTH_TOKEN=${expectedToken}`), 'revealed env missing token');

        // Wait for the real background watchdog (spawned by `start` above) to auto-stop idle tunnel & VM
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline && fs.existsSync(sessFile)) {
          await new Promise((r) => setTimeout(r, 80));
        }
        const callsText = fs.readFileSync(callsLog, 'utf8');
        assert.ok(callsText.includes('new -s test-g4 --gpu G4'), 'mock colab new --gpu G4 missing');
        assert.ok(callsText.includes('stop -s test-g4'), 'background idle watchdog failed to call colab stop -s test-g4');
        assert.equal(fs.existsSync(sessFile), false, 'background watchdog stop must clean up session file');
        assert.equal(fs.existsSync(tunnelPidFile), false, 'tunnel pidfile must be cleaned up');
        assert.equal(fs.existsSync(watchdogPidFile), false, 'watchdog pidfile must be cleaned up');
        const stAfter = await runAsync('herd-ctl', ['colab', 'status', '--session', 'test-g4', '--json'], { env: colabEnv });
        assertExit(stAfter, 0, 'status after idle auto-stop');
        assert.equal(JSON.parse(stAfter.stdout).tunnel_alive, false, 'tunnel must be stopped after idle watchdog');

        // P2-2: stale PID pointing to unrelated live process must NOT be killed by stop
        const decoy = await (async () => {
          const { spawn } = await import('node:child_process');
          return spawn('sleep', ['15'], { stdio: 'ignore' });
        })();
        try {
          fs.writeFileSync(path.join(stateDir, 'stale-sess.tunnel.pid'), `${decoy.pid}\n`, { mode: 0o600 });
          const stopStale = runSync('herd-ctl', ['colab', 'stop', '--session', 'stale-sess'], { env: colabEnv });
          assertExit(stopStale, 0, 'colab stop stale pid');
          assert.equal(fs.existsSync(path.join(stateDir, 'stale-sess.tunnel.pid')), false, 'stale pidfile should be unlinked');
          process.kill(decoy.pid, 0); // must still be alive
        } finally {
          decoy.kill('SIGKILL');
        }
      } finally {
        server.close();
      }
      return 'verified 0700/0600 permissions, real background idle watchdog stop, stale PID safety, and Bearer 401/200';
    });

    await runCheck('colab.dispatch_review_backend_gate', 'colab', 'dispatch-review --backend colab fails closed offline and dispatches cleanly online', async () => {
      const gateRoot = path.join(tmpRoot, 'colab-dispatch');
      const gateRepo = path.join(gateRoot, 'repo');
      const stateDir = path.join(gateRoot, 'state');
      const binDir = path.join(gateRoot, 'bin');
      fs.mkdirSync(gateRepo, { recursive: true });
      fs.mkdirSync(stateDir, { recursive: true });
      fs.mkdirSync(binDir, { recursive: true });

      assertExit(runSync('herd-ctl', ['init', gateRepo]), 0, 'init gateRepo');
      assertExit(runSync('git', ['-C', gateRepo, 'config', 'user.name', 'Test User']), 0, 'git name');
      assertExit(runSync('git', ['-C', gateRepo, 'config', 'user.email', 'test@example.com']), 0, 'git email');
      fs.writeFileSync(path.join(gateRepo, 'main.py'), 'print(1)\n', 'utf8');
      assertExit(
        runSync('herd-ctl', ['git-record', '--cwd', gateRepo, '--role', 'orchestrator', '--task', 'CB-0', '--files', 'main.py', '--summary', 'init', '--no-memory-sync']),
        0,
        'seed commit'
      );

      const hcLog = path.join(gateRoot, 'hc.log');
      const mockHc = path.join(binDir, 'hc');
      fs.writeFileSync(
        mockHc,
        `#!/usr/bin/env python3
import json, sys
with open(${JSON.stringify(hcLog)}, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(sys.argv[1:]) + "\\n")
if sys.argv[1:3] == ["ls", "--json"]:
    print(json.dumps({"terminals": [
        {"address": "c1", "id": "c1", "state": "live", "labels": {"herd.role": "orchestrator", "herd.model": "Orchestrator (Neon)"}, "cwd": ${JSON.stringify(gateRepo)}, "space_name": "Gate", "status": {"state": "idle"}},
        {"address": "c4", "id": "c4", "state": "live", "labels": {"herd.role": "reviewer", "herd.model": "Claude Sonnet 5.5 (High)"}, "cwd": ${JSON.stringify(gateRepo)}, "space_name": "Gate", "status": {"state": "idle"}},
    ]}))
    sys.exit(0)
if len(sys.argv) >= 3 and sys.argv[1] == "get":
    tid = sys.argv[2]
    data = {
        "c1": {"address": "c1", "id": "c1", "state": "live", "labels": {"herd.role": "orchestrator", "herd.model": "Orchestrator (Neon)"}, "cwd": ${JSON.stringify(gateRepo)}, "space_name": "Gate", "status": {"state": "idle"}},
        "c4": {"address": "c4", "id": "c4", "state": "live", "labels": {"herd.role": "reviewer", "herd.model": "Claude Sonnet 5.5 (High)"}, "cwd": ${JSON.stringify(gateRepo)}, "space_name": "Gate", "status": {"state": "idle"}},
    }
    print(json.dumps(data.get(tid, {})))
    sys.exit(0)
if len(sys.argv) >= 2 and sys.argv[1] == "run":
    print(json.dumps({"address": "rev-colab-1", "first_message": {"sent": True}}))
    sys.exit(0)
print("{}")
`,
        { mode: 0o755 }
      );

      const fakeHomeGate = path.join(gateRoot, 'fake-home');
      fs.mkdirSync(path.join(fakeHomeGate, '.codex'), { recursive: true });
      fs.writeFileSync(path.join(fakeHomeGate, '.codex', 'config.toml'), 'model = "gpt-5.6-terra"\n', 'utf8');

      const gateEnv = {
        ...BASE_ENV,
        HOME: fakeHomeGate,
        PATH: `${binDir}:${BASE_ENV.PATH || ''}`,
        HERD_COLAB_STATE_DIR: stateDir,
        HERD_COLAB_DIR: path.join(REPO_ROOT, 'system', 'colab-maya'),
      };

      // 1. Offline session must fail closed and NOT call hc run
      const offlineRes = runSync(
        'herd-ctl',
        ['dispatch-review', '--cwd', gateRepo, '--backend', 'colab', '--scope', 'Audit'],
        { env: gateEnv }
      );
      assertExit(offlineRes, 1, 'dispatch-review --backend colab must fail closed when inactive');
      assert.match(offlineRes.stderr, /not active\/ready/);

      // 2. Unauthenticated endpoint (auth_enforced=false) must fail closed on both launch-client and dispatch-review
      let requireAuth = true;
      const apiKey = 'sk-colab-dispatch123';
      const srv = http.createServer((req, res) => {
        if (req.url === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"status":"ok"}');
          return;
        }
        if (req.url === '/v1/models') {
          if (requireAuth && req.headers.authorization !== `Bearer ${apiKey}`) {
            res.writeHead(401);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'GLM-5.3-Flash-Maya-L' }] }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const { port } = srv.address();
      try {
        fs.writeFileSync(
          path.join(stateDir, 'custom-g4.json'),
          JSON.stringify({
            session: 'custom-g4',
            preset: 'glm53-flash-l',
            model_name: 'GLM-5.3-Flash-Maya-L',
            local_port: port,
            api_key: apiKey,
          }),
          { mode: 0o600 }
        );

        requireAuth = false;
        const unauthDispatch = await runAsync(
          'herd-ctl',
          ['dispatch-review', '--cwd', gateRepo, '--backend', 'colab', '--colab-session', 'custom-g4', '--scope', `Audit ${gateRepo}`],
          { env: gateEnv }
        );
        assert.notEqual(unauthDispatch.code, 0, 'unauthenticated endpoint must fail closed in dispatch-review');
        const unauthLaunch = await runAsync(
          'python3',
          [path.join(REPO_ROOT, 'system', 'colab-maya', 'colab_maya.py'), 'launch-client', '--client', 'claude', '--session', 'custom-g4'],
          { env: gateEnv }
        );
        assert.notEqual(unauthLaunch.code, 0, 'unauthenticated endpoint must fail closed in launch-client');

        // 3. Authenticated custom session + codex client sets .active-session, trusts cwd, and scrubs paths in REQ-001.md
        requireAuth = true;
        const onlineRes = await runAsync(
          'herd-ctl',
          ['dispatch-review', '--cwd', gateRepo, '--backend', 'colab', '--colab-session', 'custom-g4', '--colab-client', 'codex', '--scope', `Audit ${gateRepo}/main.py`],
          { env: gateEnv }
        );
        assertExit(onlineRes, 0, 'dispatch-review --backend colab online');
        assert.match(onlineRes.stdout, /Dispatched REVIEWER-COLAB review REV-001/);
        const hcCalls = fs.readFileSync(hcLog, 'utf8');
        assert.ok(hcCalls.includes('"codex-colab-maya"'), 'expected codex-colab-maya template spawn');
        assert.equal(
          fs.readFileSync(path.join(stateDir, '.active-session'), 'utf8').trim(),
          'custom-g4',
          '.active-session must point to custom-g4 for worker launch'
        );
        const codexCfgAfter = fs.readFileSync(path.join(fakeHomeGate, '.codex', 'config.toml'), 'utf8');
        assert.ok(codexCfgAfter.includes('trust_level = "trusted"'), '--colab-client codex must ensure_codex_trusted(cwd)');
        const reqText = fs.readFileSync(path.join(gateRepo, '.herd', 'reviews', 'REQ-001.md'), 'utf8');
        assert.ok(!reqText.includes(gateRepo), `REQ-001.md must redact cwd path (${gateRepo})`);
        assert.ok(!reqText.includes(fakeHomeGate), 'REQ-001.md must redact HOME host path');
      } finally {
        srv.close();
      }
      return 'verified fail-closed offline/unauth checks, custom session + Codex trust, and REQ path redaction';
    });

    // -------------------------------------------------------------------------
    // 9. Clean-Room Universal HOME Install & Privacy/Portability Lint
    // -------------------------------------------------------------------------
    await runCheck('installer.clean_room_home_parity', 'installer', 'install.sh --dry-run is non-mutating and clean $HOME install passes check-parity.sh', () => {
      const dryHome = path.join(tmpRoot, 'dry-run-home');
      fs.mkdirSync(dryHome, { recursive: true });
      const dryRes = runSync('bash', [path.join(REPO_ROOT, 'install.sh'), '--dry-run'], {
        env: { HOME: dryHome, PATH: '/usr/local/bin:/usr/bin:/bin' },
        timeout: 20000,
      });
      assertExit(dryRes, 0, 'root install.sh --dry-run must exit 0 cleanly on unconfigured host');
      assert.match(dryRes.stdout, /\[dry-run\]/i);
      assert.deepEqual(fs.readdirSync(dryHome), [], 'install.sh --dry-run must NOT write files into fresh HOME');

      const cleanHome = path.join(tmpRoot, 'clean-user-home');
      fs.mkdirSync(cleanHome, { recursive: true });
      const cleanEnv = {
        HOME: cleanHome,
        PATH: `${path.join(cleanHome, '.local', 'bin')}:/usr/local/bin:/usr/bin:/bin`,
      };
      const instRes = runSync('bash', [path.join(REPO_ROOT, 'install.sh'), '--yes', '--no-colab', '--skip-app-deps'], {
        env: cleanEnv,
        timeout: 30000,
      });
      assertExit(instRes, 0, 'clean-room root install.sh');

      const parityRes = runSync('bash', [path.join(REPO_ROOT, 'system', 'check-parity.sh')], {
        env: cleanEnv,
        timeout: 20000,
      });
      assertExit(parityRes, 0, 'clean-room system/check-parity.sh');
      assert.match(parityRes.stdout, /PARITY CHECK OK/);

      const mcpCfg = fs.readFileSync(path.join(cleanHome, '.gemini', 'config', 'mcp_config.json'), 'utf8');
      assert.ok(mcpCfg.includes(`${cleanHome}/.local/bin/codebase-memory-mcp`), 'mcp_config.json must render target $HOME');
      assert.ok(!mcpCfg.includes('{{HOME}}'), 'mcp_config.json must not retain {{HOME}} placeholder');

      const codexTpl = fs.readFileSync(path.join(cleanHome, '.config', 'herdr-core', 'templates', 'codex-reviewer.md'), 'utf8');
      assert.ok(codexTpl.includes(`${cleanHome}/Documents/Obsidian Vault`), 'codex-reviewer.md must render target $HOME');
      assert.ok(fs.existsSync(path.join(cleanHome, '.config', 'herd', 'scheduler.json')), 'starter scheduler.json missing');
      assert.ok(fs.existsSync(path.join(cleanHome, 'Documents', 'Obsidian Vault', '00 - Studio HQ.md')), 'starter Vault missing');
      assert.ok(fs.existsSync(path.join(cleanHome, '.local', 'bin', 'herd-colab-launch')), 'herd-colab-launch symlink missing');
      return 'root install.sh --dry-run exited 0 with 0 mutations; clean HOME install cleared check-parity.sh';
    });

    await runCheck('security.public_repo_privacy_lint', 'security', 'Tracked & non-ignored repo files contain zero personal paths, emails, or tokens', () => {
      const tracked = runSync('git', ['-C', REPO_ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard']).stdout.split('\0').filter(Boolean);
      const hostUser = os.userInfo().username;
      const forbiddenLiterals = [];
      if (hostUser && !['root', 'runner', 'ci', 'user'].includes(hostUser)) {
        forbiddenLiterals.push(`/home/${hostUser}`, `/Users/${hostUser}`, `${hostUser}-`);
      }
      const extraBlocklist = String(process.env.HERD_PRIVACY_BLOCKLIST || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      forbiddenLiterals.push(...extraBlocklist);

      const forbiddenRegexes = [
        /[A-Za-z0-9._%+-]+@(?!example\.)(?:gmail\.com|yahoo\.com|hotmail\.com|proton\.me)/i,
        /\/(?:home|Users)\/[A-Za-z0-9._-]+\//,
        /\bsk-colab-[a-f0-9]{16,}/,
        /\bghp_[A-Za-z0-9]{20,}/,
        /\bAIza[0-9A-Za-z_-]{20,}/,
      ];
      const violations = [];
      for (const rel of tracked) {
        if (/\.(png|jpg|jpeg|svg|ico|woff2?)$/i.test(rel)) continue;
        const abs = path.join(REPO_ROOT, rel);
        if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
        const txt = fs.readFileSync(abs, 'utf8');
        for (const lit of forbiddenLiterals) {
          if (txt.toLowerCase().includes(lit.toLowerCase())) {
            violations.push(`${rel}: forbidden host/private literal '${lit}'`);
          }
        }
        for (const rx of forbiddenRegexes) {
          const m = txt.match(rx);
          if (m) {
            violations.push(`${rel}: forbidden pattern ${rx} (${m[0]})`);
          }
        }
      }
      assert.deepEqual(violations, [], `Privacy lint violations:\n${violations.join('\n')}`);
      return `scanned ${tracked.length} paths cleanly with dynamic host/email/secret checks`;
    });

    // Global post-condition check ensuring live host artifacts were never touched
    await runCheck('safety.live_host_isolation_audit', 'safety', 'live Vault, scheduler.json, worktrees, and codex config untouched', () => {
      assert.equal(sha256IfExists(LIVE_CODEX_CONFIG), codexBeforeSha, 'live ~/.codex/config.toml drifted');
      assert.equal(statMtimeIfExists(LIVE_SCHEDULER_CFG), schedulerBeforeMtime, 'live ~/.config/herd/scheduler.json mtime changed');
      if (!liveHubExistedBefore) {
        assert.equal(fs.existsSync(liveVaultProjectHub), false, 'live Vault received stray project hub');
      }
      if (!liveWtExistedBefore) {
        assert.equal(fs.existsSync(liveWorktreeProjectDir), false, 'live ~/.herdr/worktrees received stray directory');
      }
      return 'all live host paths confirmed untouched';
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'system',
    passed,
    failed,
    total: checks.length,
    timestamp: new Date().toISOString(),
    durationMs: Date.now() - suiteStart,
    checks,
  };

  fs.mkdirSync(path.dirname(RESULT_PATH), { recursive: true });
  fs.writeFileSync(RESULT_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  const failure = {
    suite: 'system',
    passed: 0,
    failed: 1,
    total: 1,
    timestamp: new Date().toISOString(),
    durationMs: 0,
    checks: [
      {
        id: 'suite.fatal',
        category: 'runner',
        name: 'Unhandled suite error',
        status: 'fail',
        passed: false,
        durationMs: 0,
        details: err instanceof Error ? err.stack || err.message : String(err),
      },
    ],
  };
  fs.mkdirSync(path.dirname(RESULT_PATH), { recursive: true });
  fs.writeFileSync(RESULT_PATH, JSON.stringify(failure, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(failure, null, 2));
  process.exit(1);
});
