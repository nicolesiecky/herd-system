#!/usr/bin/env node
/**
 * Pairwise verification suite: `impeccable` + `inspo` token alignment & zero detector issues.
 */

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const COMPONENT_PATH = path.join(FIXTURES_DIR, 'inspo-component.html');
const INSPO_DIR = path.join(REPO_ROOT, 'tests', 'skills', 'inspo', 'artifacts');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');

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

async function runDetect(url) {
  try {
    const { stdout, stderr } = await execFileAsync('npx', ['--yes', 'impeccable', 'detect', url, '--json'], {
      cwd: FIXTURES_DIR,
      encoding: 'utf8',
      timeout: 45000,
    });
    return { code: 0, stdout, stderr, findings: JSON.parse(stdout) };
  } catch (err) {
    const stdout = typeof err.stdout === 'string' ? err.stdout : String(err.stdout || '[]');
    let findings = [];
    try { findings = JSON.parse(stdout); } catch { findings = []; }
    return { code: typeof err.code === 'number' ? err.code : 1, stdout, stderr: String(err.stderr || ''), findings };
  }
}

async function main() {
  const start = Date.now();
  const checks = [];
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
    await runCheck('pair.inspo_tokens_verified', 'component uses verified unkey-com & turso-tech tokens', () => {
      const unkey = JSON.parse(fs.readFileSync(path.join(INSPO_DIR, 'unkey-com.json'), 'utf8'));
      const turso = JSON.parse(fs.readFileSync(path.join(INSPO_DIR, 'turso-tech.json'), 'utf8'));
      const html = fs.readFileSync(COMPONENT_PATH, 'utf8').toLowerCase();

      assert.ok(unkey.palette.includes('#c9e735') && html.includes('#c9e735'), 'missing Unkey lime #c9e735');
      assert.ok(turso.palette.includes('#4cfad3') && html.includes('#4cfad3'), 'missing Turso mint #4cfad3');
      assert.ok(turso.palette.includes('#2c8c7c') && html.includes('#2c8c7c'), 'missing Turso secondary teal #2c8c7c');
      assert.ok(html.includes('#090b0d'), 'missing dark charcoal base #090b0d');
      assert.ok(html.includes('6px') && html.includes('12px'), 'missing inspo radius tokens 6px / 12px');
      return 'verified #090b0d, #4cfad3, #2c8c7c, #c9e735, and 6px/12px radii from inspo artifacts';
    });

    await runCheck('pair.impeccable_detect_clean', 'npx impeccable detect reports 0 issues on inspo-styled component', async () => {
      const srv = await startChildServer();
      serverProc = srv.proc;
      const res = await runDetect(`http://127.0.0.1:${srv.port}/inspo-component.html`);
      assert.equal(res.code, 0, `impeccable detect exited ${res.code}: ${JSON.stringify(res.findings)}`);
      assert.equal(res.findings.length, 0, `expected 0 findings, got ${JSON.stringify(res.findings)}`);
      return '0 anti-pattern findings on inspo-styled component';
    });
  } finally {
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:impeccable+inspo',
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
    suite: 'skill:impeccable+inspo',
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
