#!/usr/bin/env node
/**
 * Comprehensive verification suite for Studio Obsidian Vault structure,
 * Obsidian Bases/JSON configs, .gitignore rules, Global Graphify recall,
 * isolated /tmp Vault sync/learn/recall/git-record behavior, and
 * codebase-memory-mcp stdio JSON-RPC tool discovery.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');

const REAL_HOME = os.homedir();
const LIVE_VAULT = path.join(REAL_HOME, 'Documents', 'Obsidian Vault');
const GLOBAL_GRAPH_PATH = path.join(REAL_HOME, '.graphify', 'global-graph.json');
const EXPECTED_MCP_TOOLS = [
  'index_repository',
  'search_graph',
  'query_graph',
  'trace_path',
  'get_code_snippet',
  'get_file_outline',
  'get_graph_schema',
  'compare_graphs',
  'get_architecture',
  'search_code',
  'list_projects',
  'delete_project',
  'index_status',
  'check_index_coverage',
  'detect_changes',
  'manage_adr',
  'ingest_traces',
];

function runSync(cmd, args, options = {}) {
  const { cwd = REPO_ROOT, env = process.env, timeout = 30000 } = options;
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

function assertExit(res, expectedCode, context) {
  assert.equal(
    res.code,
    expectedCode,
    `${context}: expected exit ${expectedCode}, got ${res.code}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`
  );
}

function parseYamlViaPython(filePath) {
  const pyCode = [
    'import json, sys, yaml',
    'with open(sys.argv[1], "r", encoding="utf-8") as fh:',
    '    data = yaml.safe_load(fh)',
    'print(json.dumps(data))',
  ].join('\n');
  const res = runSync('python3', ['-c', pyCode, filePath]);
  assertExit(res, 0, `python3 yaml.safe_load(${path.basename(filePath)})`);
  return JSON.parse(res.stdout);
}

function resolveCodebaseMemoryMcpBin() {
  const whichRes = runSync('which', ['codebase-memory-mcp']);
  if (whichRes.code === 0 && whichRes.stdout.trim()) {
    return whichRes.stdout.trim();
  }
  const fallback = path.join(REAL_HOME, '.local', 'bin', 'codebase-memory-mcp');
  assert.ok(fs.existsSync(fallback), `codebase-memory-mcp binary not found in PATH or ${fallback}`);
  return fallback;
}

async function queryMcpStdioTools(binPath, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdoutBuf = '';
    let stderrBuf = '';
    const responses = new Map();
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill('SIGKILL');
      reject(new Error(`Timed out waiting for MCP stdio response after ${timeoutMs}ms. stderr=${stderrBuf}`));
    }, timeoutMs);

    const cleanup = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        proc.stdin.end();
      } catch {
        // ignore close errors
      }
      if (!proc.killed) {
        proc.kill('SIGTERM');
      }
      if (err) reject(err);
      else resolve(value);
    };

    proc.on('error', (err) => cleanup(err));
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (msg.id !== undefined) {
          responses.set(msg.id, msg);
        }
        if (msg.id === 1 && !responses.has(2)) {
          if (msg.error) {
            cleanup(new Error(`MCP initialize error: ${JSON.stringify(msg.error)}`));
            return;
          }
          proc.stdin.write(
            JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'
          );
          proc.stdin.write(
            JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n'
          );
        } else if (msg.id === 2) {
          if (msg.error) {
            cleanup(new Error(`MCP tools/list error: ${JSON.stringify(msg.error)}`));
            return;
          }
          cleanup(null, {
            initResult: responses.get(1)?.result,
            toolsResult: msg.result,
          });
        }
      }
    });

    proc.on('exit', (code) => {
      if (!settled) {
        cleanup(new Error(`codebase-memory-mcp exited early with code ${code}; stderr=${stderrBuf}`));
      }
    });

    proc.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'herd-vault-test', version: '1.0.0' },
        },
      }) + '\n'
    );
  });
}

function createIsolatedVault(vaultDir) {
  fs.mkdirSync(path.join(vaultDir, '01 - Identity & Brand'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, '02 - Projects'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, '03 - Playbooks & Lessons', 'Entries'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, '04 - Templates'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, '99 - Code Graphs'), { recursive: true });

  fs.writeFileSync(
    path.join(vaultDir, '00 - Studio HQ.md'),
    [
      '---',
      'title: Studio HQ',
      'type: dashboard',
      '---',
      '',
      '# Studio HQ',
      '',
      '<!-- HERD:PROJECTS:START -->',
      '<!-- HERD:PROJECTS:END -->',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(
    path.join(vaultDir, '01 - Identity & Brand', 'Studio Profile.md'),
    '# Studio Profile\n\n- **Owner**: `test-runner`\n',
    'utf8'
  );

  const playbooks = [
    ['Cross-Project Lessons.md', 'LESSONS'],
    ['Architecture Decisions.md', 'ADRS'],
    ['Security Patterns.md', 'SECURITY'],
  ];
  for (const [fname, marker] of playbooks) {
    fs.writeFileSync(
      path.join(vaultDir, '03 - Playbooks & Lessons', fname),
      `# ${fname.replace(/\.md$/, '')}\n\n<!-- HERD:${marker}:START -->\n<!-- HERD:${marker}:END -->\n`,
      'utf8'
    );
  }
}

async function main() {
  const suiteStart = Date.now();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-vault-test-'));
  const checks = [];

  const liveProjectsSnapshot = fs.existsSync(path.join(LIVE_VAULT, '02 - Projects'))
    ? fs.readdirSync(path.join(LIVE_VAULT, '02 - Projects')).sort()
    : [];
  const liveEntriesSnapshot = fs.existsSync(path.join(LIVE_VAULT, '03 - Playbooks & Lessons', 'Entries'))
    ? fs.readdirSync(path.join(LIVE_VAULT, '03 - Playbooks & Lessons', 'Entries')).sort()
    : [];
  const liveHqMtimeBefore = fs.existsSync(path.join(LIVE_VAULT, '00 - Studio HQ.md'))
    ? fs.statSync(path.join(LIVE_VAULT, '00 - Studio HQ.md')).mtimeMs
    : null;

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

  try {
    // -------------------------------------------------------------------------
    // 1. Real Studio Vault Structure & Configs (Read-Only)
    // -------------------------------------------------------------------------
    await runCheck('vault.studio_hq_markers', 'vault', '00 - Studio HQ.md markers and index links', () => {
      const hqPath = path.join(LIVE_VAULT, '00 - Studio HQ.md');
      assert.ok(fs.existsSync(hqPath), `missing ${hqPath}`);
      const hq = fs.readFileSync(hqPath, 'utf8');
      const startIdx = hq.indexOf('<!-- HERD:PROJECTS:START -->');
      const endIdx = hq.indexOf('<!-- HERD:PROJECTS:END -->');
      assert.ok(startIdx !== -1 && endIdx !== -1 && startIdx < endIdx, 'invalid HERD:PROJECTS markers');
      for (const link of ['Projects.base', 'Lessons.base', 'Studio Profile', 'Cross-Project Lessons', 'Architecture Decisions', 'Security Patterns']) {
        assert.ok(hq.includes(link), `Studio HQ missing reference to ${link}`);
      }
      return '00 - Studio HQ.md markers ordered and all database/playbook links present';
    });

    await runCheck('vault.bases_yaml_valid', 'vault', 'Projects.base and Lessons.base valid YAML via python3 yaml.safe_load', () => {
      const projectsBase = parseYamlViaPython(path.join(LIVE_VAULT, 'Projects.base'));
      const lessonsBase = parseYamlViaPython(path.join(LIVE_VAULT, 'Lessons.base'));

      assert.ok(projectsBase && typeof projectsBase === 'object', 'Projects.base must parse to object');
      assert.ok(projectsBase.filters, 'Projects.base missing filters');
      assert.ok(projectsBase.properties && projectsBase.properties['note.graph_nodes'], 'Projects.base missing properties');
      assert.ok(Array.isArray(projectsBase.views) && projectsBase.views[0]?.type === 'table', 'Projects.base missing table view');

      assert.ok(lessonsBase && typeof lessonsBase === 'object', 'Lessons.base must parse to object');
      assert.ok(Array.isArray(lessonsBase.filters?.or) && lessonsBase.filters.or.length >= 4, 'Lessons.base missing filter branches');
      assert.ok(lessonsBase.properties && lessonsBase.properties['note.type'], 'Lessons.base missing properties');
      assert.ok(Array.isArray(lessonsBase.views) && lessonsBase.views[0]?.type === 'table', 'Lessons.base missing table view');
      return 'Projects.base & Lessons.base parsed cleanly via python3 yaml.safe_load';
    });

    await runCheck('vault.identity_playbooks_templates', 'vault', 'Studio Profile, 3 Playbooks, and 4 Templates exist', () => {
      const profilePath = path.join(LIVE_VAULT, '01 - Identity & Brand', 'Studio Profile.md');
      assert.ok(fs.existsSync(profilePath), 'missing Studio Profile.md');
      const profile = fs.readFileSync(profilePath, 'utf8');
      assert.match(profile, /Studio Profile/i);

      const playbookSpecs = [
        ['Cross-Project Lessons.md', 'LESSONS'],
        ['Architecture Decisions.md', 'ADRS'],
        ['Security Patterns.md', 'SECURITY'],
      ];
      for (const [fname, marker] of playbookSpecs) {
        const pbPath = path.join(LIVE_VAULT, '03 - Playbooks & Lessons', fname);
        assert.ok(fs.existsSync(pbPath), `missing playbook ${fname}`);
        const text = fs.readFileSync(pbPath, 'utf8');
        assert.ok(text.includes(`<!-- HERD:${marker}:START -->`), `${fname} missing START marker`);
        assert.ok(text.includes(`<!-- HERD:${marker}:END -->`), `${fname} missing END marker`);
      }

      const templatesDir = path.join(LIVE_VAULT, '04 - Templates');
      const expectedTemplates = ['ADR.md', 'Intake Profile.md', 'Project Hub.md', 'Review Lesson.md'];
      const actualTemplates = fs.readdirSync(templatesDir).filter((f) => f.endsWith('.md')).sort();
      assert.deepEqual(actualTemplates, expectedTemplates, '04 - Templates must contain the 4 expected templates');
      return 'verified Studio Profile.md, 3 Playbooks with markers, and 4 Templates';
    });

    await runCheck('vault.obsidian_json_configs', 'vault', '.obsidian/{graph,templates,bookmarks}.json valid with 5 colorGroups', () => {
      const obsDir = path.join(LIVE_VAULT, '.obsidian');
      const graphCfg = JSON.parse(fs.readFileSync(path.join(obsDir, 'graph.json'), 'utf8'));
      const templatesCfg = JSON.parse(fs.readFileSync(path.join(obsDir, 'templates.json'), 'utf8'));
      const bookmarksCfg = JSON.parse(fs.readFileSync(path.join(obsDir, 'bookmarks.json'), 'utf8'));

      assert.ok(Array.isArray(graphCfg.colorGroups), 'graph.json colorGroups must be array');
      assert.equal(graphCfg.colorGroups.length, 5, `expected 5 colorGroups, got ${graphCfg.colorGroups.length}`);
      const groupQueries = graphCfg.colorGroups.map((g) => String(g.query || '')).join('\n');
      for (const folder of ['01 - Identity & Brand', '02 - Projects', '03 - Playbooks & Lessons', '99 - Code Graphs', '04 - Templates']) {
        assert.ok(groupQueries.includes(folder), `graph.json colorGroups missing ${folder}`);
      }

      assert.equal(templatesCfg.folder, '04 - Templates', 'templates.json must point to 04 - Templates');
      assert.ok(Array.isArray(bookmarksCfg.items) && bookmarksCfg.items.length >= 5, 'bookmarks.json must have >= 5 items');
      for (const item of bookmarksCfg.items) {
        if (item.path) {
          assert.ok(fs.existsSync(path.join(LIVE_VAULT, item.path)), `bookmarked path missing: ${item.path}`);
        }
      }
      return `graph.json has 5 colorGroups; templates.json -> 04 - Templates; ${bookmarksCfg.items.length} valid bookmarks`;
    });

    await runCheck('vault.gitignore_code_graphs', 'vault', '.gitignore ignores regenerable AST stubs while tracking GRAPH_REPORT.md', () => {
      const giPath = path.join(LIVE_VAULT, '.gitignore');
      assert.ok(fs.existsSync(giPath), 'Vault .gitignore missing');
      const giText = fs.readFileSync(giPath, 'utf8');
      assert.ok(giText.includes('99 - Code Graphs/**'), '.gitignore missing 99 - Code Graphs/**');
      assert.ok(giText.includes('!99 - Code Graphs/*/GRAPH_REPORT.md'), '.gitignore missing GRAPH_REPORT.md exception');

      let gitVaultRoot = LIVE_VAULT;
      if (!fs.existsSync(path.join(LIVE_VAULT, '.git'))) {
        gitVaultRoot = path.join(tmpRoot, 'gi-check-vault');
        fs.mkdirSync(gitVaultRoot, { recursive: true });
        fs.copyFileSync(giPath, path.join(gitVaultRoot, '.gitignore'));
        assertExit(runSync('git', ['-C', gitVaultRoot, 'init', '-b', 'main']), 0, 'init tmp vault git for gitignore check');
      }

      const ignoredStub = runSync('git', ['-C', gitVaultRoot, 'check-ignore', '-q', '99 - Code Graphs/sample/graph.json']);
      assertExit(ignoredStub, 0, 'graph.json must be gitignored');
      const ignoredNotes = runSync('git', ['-C', gitVaultRoot, 'check-ignore', '-q', '99 - Code Graphs/sample/sample-node.md']);
      assertExit(ignoredNotes, 0, 'code graph AST note stubs must be gitignored');
      const trackedReport = runSync('git', ['-C', gitVaultRoot, 'check-ignore', '-q', '99 - Code Graphs/sample/GRAPH_REPORT.md']);
      assertExit(trackedReport, 1, 'GRAPH_REPORT.md must NOT be gitignored');
      const ignoredWs = runSync('git', ['-C', gitVaultRoot, 'check-ignore', '-q', '.obsidian/workspace.json']);
      assertExit(ignoredWs, 0, '.obsidian/workspace.json must be gitignored');
      return 'verified git check-ignore excludes AST stubs & workspace.json while keeping GRAPH_REPORT.md';
    });

    // -------------------------------------------------------------------------
    // 2. Global Graphify & herd-ctl memory recall
    // -------------------------------------------------------------------------
    const liveGlobalReady = (() => {
      if (!fs.existsSync(GLOBAL_GRAPH_PATH)) return false;
      try {
        const g = JSON.parse(fs.readFileSync(GLOBAL_GRAPH_PATH, 'utf8'));
        const repos = new Set((g.nodes || []).map((n) => n.repo).filter(Boolean));
        return repos.size >= 6;
      } catch {
        return false;
      }
    })();
    const graphTestVault = path.join(tmpRoot, 'graph-fixture-vault');
    const graphFixturePath = path.join(tmpRoot, 'global-graph.json');
    if (!liveGlobalReady) {
      createIsolatedVault(graphTestVault);
      const repos = ['herd-system', 'edge-gateway', 'billing-api', 'ui-kit', 'docs-cli', 'worker-core'];
      const nodes = [];
      const links = [];
      for (const r of repos) {
        const graphDir = path.join(graphTestVault, '99 - Code Graphs', r);
        fs.mkdirSync(graphDir, { recursive: true });
        fs.writeFileSync(path.join(graphDir, 'GRAPH_REPORT.md'), `# ${r} Graph\n`, 'utf8');
        nodes.push({ id: `${r}:main`, label: `${r}_main`, repo: r, source_file: 'src/index.ts', community: 0 });
        nodes.push({ id: `${r}:auth`, label: `${r}_auth_herd`, repo: r, source_file: 'src/auth.ts', community: 1 });
        links.push({ source: `${r}:main`, target: `${r}:auth`, relation: 'calls' });
      }
      fs.writeFileSync(graphFixturePath, JSON.stringify({ nodes, links }, null, 2) + '\n', 'utf8');
    }
    const graphTestEnv = liveGlobalReady
      ? process.env
      : { ...process.env, HERD_OBSIDIAN_VAULT: graphTestVault, HERD_GLOBAL_GRAPH_PATH: graphFixturePath };
    const effectiveGlobalPath = liveGlobalReady ? GLOBAL_GRAPH_PATH : graphFixturePath;

    await runCheck('graphify.global_graph_repos', 'graphify', 'Global Graphify indexes >=6 repositories', () => {
      assert.ok(fs.existsSync(effectiveGlobalPath), `missing ${effectiveGlobalPath}`);
      const globalGraph = JSON.parse(fs.readFileSync(effectiveGlobalPath, 'utf8'));
      assert.ok(Array.isArray(globalGraph.nodes) && globalGraph.nodes.length > 0, 'global-graph.json has no nodes');
      assert.ok(Array.isArray(globalGraph.links) && globalGraph.links.length > 0, 'global-graph.json has no links');
      const repos = [...new Set(globalGraph.nodes.map((n) => n.repo).filter(Boolean))].sort();
      assert.ok(repos.length >= 6, `expected >= 6 indexed repos in global-graph.json, got ${repos.length}: ${repos.join(', ')}`);

      const statusRes = runSync('herd-ctl', ['memory', 'status', '--json'], { env: graphTestEnv });
      assertExit(statusRes, 0, 'herd-ctl memory status --json');
      const memStatus = JSON.parse(statusRes.stdout);
      assert.equal(memStatus.global_graph_exists, true);
      assert.ok(Array.isArray(memStatus.code_graphs) && memStatus.code_graphs.length >= 6, 'expected >= 6 Vault code_graphs');
      return `${repos.length} repos (${globalGraph.nodes.length} nodes, ${globalGraph.links.length} links): ${repos.join(', ')}`;
    });

    await runCheck('graphify.memory_recall_live', 'graphify', 'herd-ctl memory recall returns Vault and Global Graphify hits', () => {
      const recRes = runSync('herd-ctl', ['memory', 'recall', 'herd', '--cwd', REPO_ROOT, '--json'], { env: graphTestEnv });
      assertExit(recRes, 0, 'herd-ctl memory recall herd --json');
      const data = JSON.parse(recRes.stdout);
      assert.ok(Array.isArray(data.vault_hits) && data.vault_hits.length >= 2, `expected >= 2 vault_hits, got ${data.vault_hits?.length}`);
      assert.equal(data.global_graph?.status, 'hit', `expected global_graph hit, got ${data.global_graph?.status}`);
      assert.ok((data.global_graph?.output || '').length > 0, 'global_graph output must not be empty');
      return `vault_hits=${data.vault_hits.length}, global_graph.status=${data.global_graph.status}`;
    });

    // -------------------------------------------------------------------------
    // 3. Isolated /tmp Vault Test (HERD_OBSIDIAN_VAULT=/tmp/...)
    // -------------------------------------------------------------------------
    const tmpVault = path.join(tmpRoot, 'isolated-vault');
    createIsolatedVault(tmpVault);
    const tmpRepoName = `vault-test-proj-${process.pid}`;
    const tmpRepo = path.join(tmpRoot, tmpRepoName);
    fs.mkdirSync(tmpRepo, { recursive: true });
    const isoEnv = { ...process.env, HERD_OBSIDIAN_VAULT: tmpVault };

    await runCheck('isolated.memory_sync_and_manual_preservation', 'isolated-vault', 'memory sync & verbatim <!-- HERD:MANUAL:START --> preservation', () => {
      assertExit(runSync('herd-ctl', ['init', tmpRepo], { env: isoEnv }), 0, 'init tmpRepo');
      assertExit(runSync('git', ['-C', tmpRepo, 'config', 'user.name', 'Vault Test'], { env: isoEnv }), 0, 'git user.name');
      assertExit(runSync('git', ['-C', tmpRepo, 'config', 'user.email', 'vault-test@example.com'], { env: isoEnv }), 0, 'git user.email');

      fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'src', 'app.js'), 'export const v = 1;\n', 'utf8');
      assertExit(
        runSync('herd-ctl', ['git-record', '--cwd', tmpRepo, '--role', 'orchestrator', '--task', 'V-1', '--files', 'src/app.js', '--summary', 'initial commit', '--no-memory-sync'], { env: isoEnv }),
        0,
        'initial git-record'
      );

      // Initial sync
      assertExit(runSync('herd-ctl', ['memory', 'sync', '--cwd', tmpRepo, '--vault', tmpVault], { env: isoEnv }), 0, 'initial memory sync');
      const hubPath = path.join(tmpVault, '02 - Projects', tmpRepoName, `${tmpRepoName}.md`);
      assert.ok(fs.existsSync(hubPath), 'project hub missing after memory sync');

      // Insert custom manual section below <!-- HERD:MANUAL:START -->
      const customBlock = [
        '## Manual Notes & Context',
        '',
        'Custom architectural note: KEEP-THIS-VERBATIM-987654.',
        '- [[Custom Link]] with `inline_code` and special chars: <alpha & beta>',
        '',
        '```sql',
        'SELECT id, tenant_id FROM accounts;',
        '```',
        '<!-- HERD:MANUAL:END -->',
      ].join('\n');
      const hubBefore = fs.readFileSync(hubPath, 'utf8');
      const updatedBeforeSync = hubBefore.split('<!-- HERD:MANUAL:START -->')[0] + '<!-- HERD:MANUAL:START -->\n' + customBlock + '\n';
      fs.writeFileSync(hubPath, updatedBeforeSync, 'utf8');

      // Update BRIEF.md & re-sync using HERD_OBSIDIAN_VAULT env var (omitting --vault)
      fs.writeFileSync(path.join(tmpRepo, '.herd', 'BRIEF.md'), '# Updated Brief\n\nNew sync marker VERIFY-SYNC-TOKEN.\n', 'utf8');
      assertExit(runSync('herd-ctl', ['memory', 'sync', '--cwd', tmpRepo], { env: isoEnv }), 0, 're-sync via HERD_OBSIDIAN_VAULT');

      const hubAfter = fs.readFileSync(hubPath, 'utf8');
      assert.ok(hubAfter.includes('VERIFY-SYNC-TOKEN'), 'updated BRIEF highlight must appear in synced block');
      const afterManual = hubAfter.split('<!-- HERD:MANUAL:START -->')[1];
      assert.equal(afterManual.trim(), customBlock.trim(), 'content below <!-- HERD:MANUAL:START --> must be preserved verbatim');

      const hqText = fs.readFileSync(path.join(tmpVault, '00 - Studio HQ.md'), 'utf8');
      assert.ok(hqText.includes(`[[02 - Projects/${tmpRepoName}/${tmpRepoName}\\|${tmpRepoName}]]`), 'isolated Studio HQ table updated');
      return 'memory sync updated SYNC block, updated isolated Studio HQ, and preserved MANUAL block byte-for-byte';
    });

    await runCheck('isolated.memory_learn_all_4_kinds', 'isolated-vault', 'memory learn works for lesson, adr, security, and intake', () => {
      // 1. lesson
      assertExit(
        runSync('herd-ctl', [
          'memory', 'learn',
          '--kind', 'lesson',
          '--title', 'Atomic Lock Verification Lesson',
          '--body', 'Always verify flock mutual exclusion under parallel processes.',
          '--project', tmpRepoName,
          '--tags', 'locks,testing',
        ], { env: isoEnv }),
        0,
        'memory learn lesson'
      );

      // 2. adr
      assertExit(
        runSync('herd-ctl', [
          'memory', 'learn',
          '--kind', 'adr',
          '--title', 'MCP Stdio Line Framing ADR',
          '--body', 'Communicate over newline-delimited JSON-RPC 2.0 on stdio.',
          '--project', tmpRepoName,
          '--tags', 'mcp,adr',
        ], { env: isoEnv }),
        0,
        'memory learn adr'
      );

      // 3. security
      assertExit(
        runSync('herd-ctl', [
          'memory', 'learn',
          '--kind', 'security',
          '--title', 'Vault Path Containment Pattern',
          '--body', 'Reject relative traversal escaping Obsidian Vault root.',
          '--project', tmpRepoName,
          '--tags', 'security,path',
        ], { env: isoEnv }),
        0,
        'memory learn security'
      );

      // 4. intake (both project-scoped and studio-profile scoped)
      assertExit(
        runSync('herd-ctl', [
          'memory', 'learn',
          '--kind', 'intake',
          '--title', 'Project Brand Facts',
          '--body', 'Real verified owner details for integration suite.',
          '--project', tmpRepoName,
          '--tags', 'brand',
        ], { env: isoEnv }),
        0,
        'memory learn project intake'
      );
      assertExit(
        runSync('herd-ctl', [
          'memory', 'learn',
          '--kind', 'intake',
          '--title', 'Studio Identity Fact',
          '--body', 'Verified studio identity line.',
          '--tags', 'identity',
        ], { env: isoEnv }),
        0,
        'memory learn studio intake'
      );

      const entriesDir = path.join(tmpVault, '03 - Playbooks & Lessons', 'Entries');
      const entries = fs.readdirSync(entriesDir);
      assert.equal(entries.length, 3, `expected 3 playbook entry files, got ${entries.length}`);

      const lessonsPb = fs.readFileSync(path.join(tmpVault, '03 - Playbooks & Lessons', 'Cross-Project Lessons.md'), 'utf8');
      assert.ok(lessonsPb.includes('Atomic Lock Verification Lesson'));
      const adrsPb = fs.readFileSync(path.join(tmpVault, '03 - Playbooks & Lessons', 'Architecture Decisions.md'), 'utf8');
      assert.ok(adrsPb.includes('MCP Stdio Line Framing ADR'));
      const secPb = fs.readFileSync(path.join(tmpVault, '03 - Playbooks & Lessons', 'Security Patterns.md'), 'utf8');
      assert.ok(secPb.includes('Vault Path Containment Pattern'));

      const projIntake = fs.readFileSync(path.join(tmpVault, '02 - Projects', tmpRepoName, 'Intake Notes.md'), 'utf8');
      assert.ok(projIntake.includes('Real verified owner details for integration suite.'));
      const studioProfile = fs.readFileSync(path.join(tmpVault, '01 - Identity & Brand', 'Studio Profile.md'), 'utf8');
      assert.ok(studioProfile.includes('Verified studio identity line.'));
      return 'recorded lesson, adr, security, and project/studio intake notes in isolated /tmp vault';
    });

    await runCheck('isolated.memory_recall_and_git_record_autosync', 'isolated-vault', 'isolated memory recall & git-record auto-sync without touching real Vault', () => {
      // Recall newly learned security rule from isolated vault
      const recRes = runSync(
        'herd-ctl',
        ['memory', 'recall', 'Vault Path Containment Pattern', '--project', tmpRepoName, '--cwd', tmpRepo, '--no-graph', '--json'],
        { env: isoEnv }
      );
      assertExit(recRes, 0, 'isolated memory recall');
      const recJson = JSON.parse(recRes.stdout);
      assert.ok(recJson.vault_hits.length >= 2, 'recall should match both entry note and Security Patterns.md');
      assert.ok(recJson.vault_hits.every((h) => h.path.startsWith(tmpVault) || h.path.startsWith(tmpRepo)), 'recall hits must stay inside isolated tmp paths');

      // git-record WITHOUT --no-memory-sync triggers automatic sync to tmpVault via HERD_OBSIDIAN_VAULT
      fs.writeFileSync(path.join(tmpRepo, 'src', 'autosync.js'), 'export const synced = true;\n', 'utf8');
      assertExit(
        runSync('herd-ctl', [
          'git-record',
          '--cwd', tmpRepo,
          '--role', 'executor',
          '--task', 'TASK-SYNC',
          '--files', 'src/autosync.js',
          '--summary', 'verify git-record auto-sync to tmp vault',
        ], { env: isoEnv }),
        0,
        'git-record auto-sync'
      );

      const hubPath = path.join(tmpVault, '02 - Projects', tmpRepoName, `${tmpRepoName}.md`);
      const hubText = fs.readFileSync(hubPath, 'utf8');
      assert.ok(hubText.includes('verify git-record auto-sync to tmp vault'), 'git-record commit missing from auto-synced project hub');
      assert.ok(hubText.includes('KEEP-THIS-VERBATIM-987654'), 'git-record auto-sync must also preserve manual block');

      // Verify live Vault remained completely untouched
      const liveProjectsAfter = fs.existsSync(path.join(LIVE_VAULT, '02 - Projects'))
        ? fs.readdirSync(path.join(LIVE_VAULT, '02 - Projects')).sort()
        : [];
      const liveEntriesAfter = fs.existsSync(path.join(LIVE_VAULT, '03 - Playbooks & Lessons', 'Entries'))
        ? fs.readdirSync(path.join(LIVE_VAULT, '03 - Playbooks & Lessons', 'Entries')).sort()
        : [];
      const liveHqMtimeAfter = fs.existsSync(path.join(LIVE_VAULT, '00 - Studio HQ.md'))
        ? fs.statSync(path.join(LIVE_VAULT, '00 - Studio HQ.md')).mtimeMs
        : null;

      assert.deepEqual(liveProjectsAfter, liveProjectsSnapshot, 'live Vault 02 - Projects changed');
      assert.deepEqual(liveEntriesAfter, liveEntriesSnapshot, 'live Vault Entries changed');
      assert.equal(liveHqMtimeAfter, liveHqMtimeBefore, 'live Vault Studio HQ mtime changed');
      return 'isolated recall hit learned notes; git-record auto-synced to /tmp vault; real Vault untouched';
    });

    // -------------------------------------------------------------------------
    // 4. codebase-memory-mcp binary stdio JSON-RPC initialize + tools/list
    // -------------------------------------------------------------------------
    await runCheck('mcp.codebase_memory_stdio_tools', 'mcp', 'codebase-memory-mcp JSON-RPC initialize & tools/list returns 17 tools', async () => {
      const mcpBin = resolveCodebaseMemoryMcpBin();
      const { initResult, toolsResult } = await queryMcpStdioTools(mcpBin, 10000);

      assert.equal(initResult?.serverInfo?.name, 'codebase-memory-mcp');
      assert.ok(initResult?.capabilities?.tools, 'initialize response missing tools capability');
      const tools = toolsResult?.tools || [];
      assert.equal(tools.length, 17, `expected 17 MCP tools, got ${tools.length}`);

      const names = tools.map((t) => t.name);
      for (const expected of EXPECTED_MCP_TOOLS) {
        assert.ok(names.includes(expected), `missing expected MCP tool: ${expected}`);
      }
      for (const tool of tools) {
        assert.ok(typeof tool.description === 'string' && tool.description.length > 0, `tool ${tool.name} missing description`);
        assert.equal(tool.inputSchema?.type, 'object', `tool ${tool.name} inputSchema must be object`);
      }
      return `serverInfo=${initResult.serverInfo.name}@${initResult.serverInfo.version}, verified all 17 tools`;
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'obsidian-vault',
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
    suite: 'obsidian-vault',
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
