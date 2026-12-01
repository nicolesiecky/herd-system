#!/usr/bin/env node
/**
 * Isolated verification suite for `impeccable` skill (`npx --yes impeccable detect`).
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
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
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
    proc.stderr.on('data', (chunk) => {
      buf += chunk.toString('utf8');
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Child HTTP server exited prematurely (${code}): ${buf}`));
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
    const stderr = typeof err.stderr === 'string' ? err.stderr : String(err.stderr || '');
    let findings = [];
    try {
      findings = JSON.parse(stdout);
    } catch {
      findings = [];
    }
    return { code: typeof err.code === 'number' ? err.code : 1, stdout, stderr, findings };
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
    const srv = await startChildServer();
    serverProc = srv.proc;
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    await runCheck('impeccable.detect_bad_fixture', 'impeccable detect catches anti-patterns on flawed fixture', async () => {
      const res = await runDetect(`${baseUrl}/bad.html`);
      assert.equal(res.code, 2, `expected exit code 2 for flawed fixture, got ${res.code}; stderr=${res.stderr}`);
      assert.ok(Array.isArray(res.findings) && res.findings.length >= 1, 'expected >= 1 finding on bad.html');
      const ids = [...new Set(res.findings.map((f) => f.antipattern))];
      assert.ok(ids.includes('gradient-text') || ids.includes('side-tab') || ids.includes('ai-color-palette'), `unexpected findings: ${ids.join(', ')}`);
      return `detected ${res.findings.length} findings (${ids.join(', ')})`;
    });

    await runCheck('impeccable.detect_clean_fixture', 'impeccable detect returns 0 anti-patterns on clean fixture', async () => {
      const res = await runDetect(`${baseUrl}/clean.html`);
      assert.equal(res.code, 0, `expected exit code 0 on clean.html, got ${res.code}; findings=${JSON.stringify(res.findings)}`);
      assert.equal(res.findings.length, 0, `expected 0 findings, got ${JSON.stringify(res.findings)}`);
      return '0 primary or advisory findings on clean.html';
    });
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:impeccable',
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
    suite: 'skill:impeccable',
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
