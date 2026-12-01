#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const RESULTS_FILE = path.join(__dirname, 'results', 'latest-report.json');

const SUITES = [
  { name: 'system-orchestration', path: 'tests/system/test-herd-system.mjs' },
  { name: 'obsidian-vault-graphify', path: 'tests/obsidian-vault/test-vault-and-graph.mjs' },
  { name: 'live-4panel-agents', path: 'tests/agents/test-live-agents.mjs' },
  { name: 'impeccable', path: 'tests/skills/impeccable/test.mjs' },
  { name: 'design-taste-frontend', path: 'tests/skills/design-taste-frontend/test.mjs' },
  { name: 'inspo', path: 'tests/skills/inspo/test.mjs' },
  { name: 'cook', path: 'tests/skills/cook/test.mjs' },
  { name: 'impeccable+taste', path: 'tests/skills/impeccable+taste/test.mjs' },
  { name: 'impeccable+inspo', path: 'tests/skills/impeccable+inspo/test.mjs' },
  { name: 'impeccable+cook', path: 'tests/skills/impeccable+cook/test.mjs' },
  { name: 'taste+inspo+cook', path: 'tests/skills/taste+inspo+cook/test.mjs' },
  { name: 'all-skills-combined', path: 'tests/skills/all-skills-combined/test.mjs' },
];

function extractSummaryJson(stdout, suiteDir) {
  const resultFile = path.join(suiteDir, 'latest-result.json');
  const trimmed = (stdout || '').trim();
  const lastBrace = trimmed.lastIndexOf('{');
  if (lastBrace !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(lastBrace));
      if (typeof parsed.total === 'number' && typeof parsed.passed === 'number') {
        return parsed;
      }
    } catch {
      // Fallback to latest-result.json
    }
  }
  if (fs.existsSync(resultFile)) {
    return JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  }
  return null;
}

function main() {
  const suiteReports = [];
  let totalPassed = 0;
  let totalFailed = 0;
  let totalChecks = 0;
  let runnerErrors = 0;

  for (const s of SUITES) {
    const abs = path.join(REPO_ROOT, s.path);
    const t0 = Date.now();
    if (!fs.existsSync(abs)) {
      runnerErrors += 1;
      totalFailed += 1;
      totalChecks += 1;
      suiteReports.push({
        name: s.name,
        path: s.path,
        passed: 0,
        failed: 1,
        total: 1,
        durationMs: 0,
        exitCode: 127,
        error: `Missing test runner: ${s.path}`,
      });
      continue;
    }

    let exitCode = 0;
    let stdout = '';
    let errorMsg = '';
    try {
      stdout = execFileSync(process.execPath, [abs], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        timeout: 180000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      exitCode = err.status ?? 1;
      stdout = err.stdout || '';
      errorMsg = (err.stderr || err.message || '').trim().slice(0, 400);
    }

    const durationMs = Date.now() - t0;
    const parsed = extractSummaryJson(stdout, path.dirname(abs));
    const passed = parsed ? Number(parsed.passed || 0) : 0;
    const failed = parsed ? Number(parsed.failed || 0) : exitCode === 0 ? 0 : 1;
    const total = parsed ? Number(parsed.total || passed + failed) : 1;

    if (exitCode !== 0 && failed === 0) {
      runnerErrors += 1;
    }
    totalPassed += passed;
    totalFailed += failed + (exitCode !== 0 && failed === 0 ? 1 : 0);
    totalChecks += total;

    suiteReports.push({
      name: s.name,
      path: s.path,
      passed,
      failed,
      total,
      durationMs,
      exitCode,
      ...(errorMsg ? { error: errorMsg } : {}),
    });
  }

  const passRatePct = totalChecks > 0 ? Number(((totalPassed / totalChecks) * 100).toFixed(2)) : 0;
  const report = {
    generatedAt: new Date().toISOString(),
    passed: totalPassed,
    failed: totalFailed,
    total: totalChecks,
    passRatePct,
    runnerErrors,
    suites: suiteReports,
  };

  fs.mkdirSync(path.dirname(RESULTS_FILE), { recursive: true });
  fs.writeFileSync(RESULTS_FILE, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log('\nHerd System Master Verification Matrix');
  console.log('-'.repeat(88));
  for (const r of suiteReports) {
    const status = r.exitCode === 0 && r.failed === 0 ? 'PASS' : 'FAIL';
    const envTag =
      r.name === 'live-4panel-agents' || r.name === 'all-skills-combined' ? '[live] ' : '';
    console.log(
      `${status.padEnd(5)} ${r.name.padEnd(26)} ${String(r.passed).padStart(3)}/${String(r.total).padEnd(4)} ` +
        `(${String(r.durationMs).padStart(5)}ms)  ${envTag}${r.path}`
    );
    if (r.error) console.log(`      detail: ${r.error}`);
  }
  console.log('-'.repeat(88));
  console.log(`TOTAL: ${totalPassed}/${totalChecks} passed (${passRatePct.toFixed(2)}%), failed=${totalFailed}`);

  if (totalFailed > 0 || runnerErrors > 0 || totalChecks === 0 || passRatePct < 99.9) {
    process.exit(1);
  }
}

main();
