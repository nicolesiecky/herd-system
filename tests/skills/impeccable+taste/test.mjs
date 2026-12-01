#!/usr/bin/env node
/**
 * Pairwise verification suite: `impeccable` + `design-taste-frontend` on a single clean fixture.
 */

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const PAGE_PATH = path.join(FIXTURES_DIR, 'clean-page.html');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');
const COPY_LINT = path.join(os.homedir(), '.agents', 'skills', 'design-taste-frontend', 'scripts', 'copy-lint.mjs');

async function startChildServer() {
  const proc = spawn('node', [path.join(FIXTURES_DIR, 'serve.mjs'), FIXTURES_DIR], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Timed out waiting for child HTTP server port')), 5000);
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/PORT=(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${buf}`));
    });
  });
  return { proc, port };
}

async function runCmd(bin, args, opts = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, { encoding: 'utf8', timeout: 45000, ...opts });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : String(err.stdout || ''),
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.stderr || ''),
    };
  }
}

async function main() {
  const start = Date.now();
  const checks = [];
  const session = `imp-taste-${process.pid}-${Date.now()}`;
  let serverProc = null;

  async function runCheck(id, name, fn) {
    const t0 = Date.now();
    try {
      const details = await fn();
      checks.push({ id, name, status: 'pass', passed: true, durationMs: Date.now() - t0, details });
    } catch (err) {
      checks.push({
        id,
        name,
        status: 'fail',
        passed: false,
        durationMs: Date.now() - t0,
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    await runCheck('pair.copy_lint_zero_fail', 'design-taste-frontend copy-lint.mjs passes with 0 FAIL', async () => {
      const res = await runCmd('node', [COPY_LINT, PAGE_PATH, '--json']);
      assert.equal(res.code, 0, `copy-lint exited ${res.code}: ${res.stdout}`);
      const report = JSON.parse(res.stdout);
      const findings = report.files?.[0]?.findings || [];
      const fails = findings.filter((f) => f.sev === 'FAIL');
      const warns = findings.filter((f) => f.sev === 'WARN');
      assert.equal(fails.length, 0, `unexpected FAILs: ${JSON.stringify(fails)}`);
      assert.equal(warns.length, 0, `unexpected WARNs: ${JSON.stringify(warns)}`);
      return `0 FAIL, 0 WARN (${report.files[0].words} words)`;
    });

    const srv = await startChildServer();
    serverProc = srv.proc;
    const url = `http://127.0.0.1:${srv.port}/clean-page.html`;

    await runCheck('pair.impeccable_detect_zero_issues', 'npx impeccable detect returns 0 issues on same fixture', async () => {
      const res = await runCmd('npx', ['--yes', 'impeccable', 'detect', url, '--json'], { cwd: FIXTURES_DIR });
      assert.equal(res.code, 0, `impeccable detect exited ${res.code}: ${res.stdout}`);
      const findings = JSON.parse(res.stdout);
      assert.equal(findings.length, 0, `expected 0 findings, got ${JSON.stringify(findings)}`);
      return '0 impeccable detect issues';
    });

    await runCheck('pair.chromium_zero_overflow', 'agent-browser renders 1440x900 & 390x844 with 0 overflow', async () => {
      const openRes = await runCmd('agent-browser', ['--session', session, 'open', url]);
      assert.equal(openRes.code, 0, `agent-browser open failed: ${openRes.stderr}`);
      for (const [w, h] of [[1440, 900], [390, 844]]) {
        assert.equal((await runCmd('agent-browser', ['--session', session, 'set', 'viewport', String(w), String(h)])).code, 0);
        const evalRes = await runCmd('agent-browser', [
          '--session', session, 'eval',
          'JSON.stringify({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, siteKind: document.querySelector(\'meta[name="site-kind"]\')?.content })',
        ]);
        assert.equal(evalRes.code, 0, `eval failed: ${evalRes.stderr}`);
        const data = JSON.parse(JSON.parse(evalRes.stdout.trim()));
        assert.ok(data.scrollWidth <= data.innerWidth, `overflow at ${w}x${h}: ${data.scrollWidth} > ${data.innerWidth}`);
        assert.equal(data.siteKind, 'software');
      }
      return '0px overflow at 1440x900 and 390x844';
    });
  } finally {
    await runCmd('agent-browser', ['--session', session, 'close']);
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:impeccable+taste',
    passed,
    failed,
    total: checks.length,
    timestamp: new Date().toISOString(),
    durationMs: Date.now() - start,
    checks,
  };
  fs.writeFileSync(RESULT_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  const failure = {
    suite: 'skill:impeccable+taste',
    passed: 0,
    failed: 1,
    total: 1,
    timestamp: new Date().toISOString(),
    durationMs: 0,
    checks: [{ id: 'runner.fatal', name: 'Fatal error', status: 'fail', passed: false, durationMs: 0, details: String(err) }],
  };
  fs.writeFileSync(RESULT_PATH, JSON.stringify(failure, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(failure, null, 2));
  process.exit(1);
});
