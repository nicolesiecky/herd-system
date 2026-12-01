#!/usr/bin/env node
/**
 * Isolated verification suite for `design-taste-frontend` (`copy-lint.mjs` + agent-browser layout checks).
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
    const { stdout, stderr } = await execFileAsync(bin, args, { encoding: 'utf8', timeout: 30000, ...opts });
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
  const session = `dtf-${process.pid}-${Date.now()}`;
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
    await runCheck('taste.copy_lint_clean_fixture', 'copy-lint.mjs passes clean software fixture with 0 FAIL', async () => {
      const cleanPath = path.join(FIXTURES_DIR, 'clean-software.html');
      const res = await runCmd('node', [COPY_LINT, cleanPath, '--json']);
      assert.equal(res.code, 0, `expected exit 0 from copy-lint.mjs, got ${res.code}; stdout=${res.stdout}`);
      const report = JSON.parse(res.stdout);
      const fileRes = report.files?.[0];
      assert.ok(fileRes, 'copy-lint JSON missing files[0]');
      assert.equal(fileRes.kind, 'software', `expected kind=software, got ${fileRes.kind}`);
      const fails = (fileRes.findings || []).filter((f) => f.sev === 'FAIL');
      const warns = (fileRes.findings || []).filter((f) => f.sev === 'WARN');
      assert.equal(fails.length, 0, `unexpected copy-lint FAILs: ${JSON.stringify(fails)}`);
      assert.equal(warns.length, 0, `unexpected copy-lint WARNs: ${JSON.stringify(warns)}`);
      return `0 FAIL, 0 WARN (${fileRes.words} words, kind=${fileRes.kind})`;
    });

    await runCheck('taste.copy_lint_catches_slop', 'copy-lint.mjs fails sloppy fixture', async () => {
      const sloppyPath = path.join(FIXTURES_DIR, 'sloppy.html');
      const res = await runCmd('node', [COPY_LINT, sloppyPath, '--json']);
      assert.equal(res.code, 1, `expected exit 1 on sloppy fixture, got ${res.code}`);
      const report = JSON.parse(res.stdout);
      const fails = (report.files?.[0]?.findings || []).filter((f) => f.sev === 'FAIL');
      assert.ok(fails.length >= 2, `expected >= 2 FAIL findings, got ${fails.length}`);
      return `caught ${fails.length} FAIL categories (${fails.map((f) => f.id).join(', ')})`;
    });

    await runCheck('taste.agent_browser_viewports_and_metas', 'agent-browser renders 1440x900 & 390x844 with 0 overflow and valid metas', async () => {
      const srv = await startChildServer();
      serverProc = srv.proc;
      const url = `http://127.0.0.1:${srv.port}/clean-software.html`;

      const openRes = await runCmd('agent-browser', ['--session', session, 'open', url]);
      assert.equal(openRes.code, 0, `agent-browser open failed: ${openRes.stderr || openRes.stdout}`);

      const metrics = {};
      for (const [w, h] of [[1440, 900], [390, 844]]) {
        const vpRes = await runCmd('agent-browser', ['--session', session, 'set', 'viewport', String(w), String(h)]);
        assert.equal(vpRes.code, 0, `set viewport ${w}x${h} failed: ${vpRes.stderr}`);
        const evalRes = await runCmd('agent-browser', [
          '--session',
          session,
          'eval',
          'JSON.stringify({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, siteKind: document.querySelector(\'meta[name="site-kind"]\')?.content, pageType: document.querySelector(\'meta[name="page-type"]\')?.content, h1: document.querySelector("h1")?.textContent?.trim() })',
        ]);
        assert.equal(evalRes.code, 0, `eval at ${w}x${h} failed: ${evalRes.stderr}`);
        const parsed = JSON.parse(JSON.parse(evalRes.stdout.trim()));
        assert.ok(parsed.scrollWidth <= parsed.innerWidth, `horizontal overflow at ${w}x${h}: scrollWidth=${parsed.scrollWidth} > innerWidth=${parsed.innerWidth}`);
        assert.equal(parsed.siteKind, 'software');
        assert.equal(parsed.pageType, 'software');
        assert.ok(parsed.h1 && parsed.h1.length > 5);
        metrics[`${w}x${h}`] = parsed;
      }

      return `1440x900 overflow=${metrics['1440x900'].scrollWidth - metrics['1440x900'].innerWidth}px, 390x844 overflow=${metrics['390x844'].scrollWidth - metrics['390x844'].innerWidth}px, metas=software`;
    });
  } finally {
    await runCmd('agent-browser', ['--session', session, 'close']);
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:design-taste-frontend',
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
    suite: 'skill:design-taste-frontend',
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
