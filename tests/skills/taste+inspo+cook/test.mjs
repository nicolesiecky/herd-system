#!/usr/bin/env node
/**
 * 3-way pipeline suite: `design-taste-frontend` + `inspo` + `cook`.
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
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const PAGE_PATH = path.join(FIXTURES_DIR, 'pipeline-page.html');
const INSPO_DIR = path.join(REPO_ROOT, 'tests', 'skills', 'inspo', 'artifacts');
const REF_PNG = path.join(INSPO_DIR, 'turso-hero.png');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');
const COPY_LINT = path.join(os.homedir(), '.agents', 'skills', 'design-taste-frontend', 'scripts', 'copy-lint.mjs');
const SIDE_BY_SIDE = path.join(os.homedir(), '.agents', 'skills', 'cook', 'scripts', 'side-by-side.mjs');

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
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-3way-'));
  const session = `taste-inspo-cook-${process.pid}-${Date.now()}`;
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
    await runCheck('pipeline.inspo_tokens', 'fixture incorporates inspo palette tokens (#4cfad3, #c9e735, #090b0d)', () => {
      const unkey = JSON.parse(fs.readFileSync(path.join(INSPO_DIR, 'unkey-com.json'), 'utf8'));
      const turso = JSON.parse(fs.readFileSync(path.join(INSPO_DIR, 'turso-tech.json'), 'utf8'));
      const html = fs.readFileSync(PAGE_PATH, 'utf8').toLowerCase();
      assert.ok(turso.palette.includes('#4cfad3') && html.includes('#4cfad3'));
      assert.ok(unkey.palette.includes('#c9e735') && html.includes('#c9e735'));
      assert.ok(html.includes('#090b0d'));
      return 'verified inspo palette alignment (#4cfad3, #c9e735, #090b0d)';
    });

    await runCheck('pipeline.copy_lint', 'design-taste-frontend copy-lint.mjs passes with 0 FAIL', async () => {
      const res = await runCmd('node', [COPY_LINT, PAGE_PATH, '--json']);
      assert.equal(res.code, 0, `copy-lint exited ${res.code}: ${res.stdout}`);
      const report = JSON.parse(res.stdout);
      const findings = report.files?.[0]?.findings || [];
      assert.equal(findings.filter((f) => f.sev === 'FAIL').length, 0);
      assert.equal(findings.filter((f) => f.sev === 'WARN').length, 0);
      return `0 FAIL, 0 WARN (${report.files[0].words} words)`;
    });

    const srv = await startChildServer();
    serverProc = srv.proc;
    const url = `http://127.0.0.1:${srv.port}/pipeline-page.html`;
    const shotPath = path.join(tmpRoot, 'pipeline-1440.png');
    const comparePath = path.join(tmpRoot, 'pipeline-compare.jpg');

    await runCheck('pipeline.chromium_render', 'agent-browser renders 1440x900 & 390x844 with 0 overflow', async () => {
      assert.equal((await runCmd('agent-browser', ['--session', session, 'open', url])).code, 0, 'open failed');
      for (const [w, h] of [[1440, 900], [390, 844]]) {
        assert.equal((await runCmd('agent-browser', ['--session', session, 'set', 'viewport', String(w), String(h)])).code, 0);
        const evalRes = await runCmd('agent-browser', [
          '--session', session, 'eval',
          'JSON.stringify({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, siteKind: document.querySelector(\'meta[name="site-kind"]\')?.content })',
        ]);
        assert.equal(evalRes.code, 0);
        const data = JSON.parse(JSON.parse(evalRes.stdout.trim()));
        assert.ok(data.scrollWidth <= data.innerWidth, `overflow at ${w}x${h}`);
        assert.equal(data.siteKind, 'software');
      }
      assert.equal((await runCmd('agent-browser', ['--session', session, 'set', 'viewport', '1440', '900'])).code, 0);
      assert.equal((await runCmd('agent-browser', ['--session', session, 'screenshot', shotPath])).code, 0);
      assert.ok(fs.statSync(shotPath).size > 10000);
      return '0px overflow at 1440x900 & 390x844; captured 1440x900 still';
    });

    await runCheck('pipeline.cook_side_by_side', 'cook side-by-side.mjs compares turso-hero.png and rendered page', async () => {
      const sbsRes = await runCmd('node', [SIDE_BY_SIDE, '--out', comparePath, REF_PNG, shotPath]);
      assert.equal(sbsRes.code, 0, `side-by-side failed: ${sbsRes.stderr || sbsRes.stdout}`);
      const probeRes = await runCmd('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', comparePath,
      ]);
      assert.equal(probeRes.code, 0);
      const stream = JSON.parse(probeRes.stdout).streams?.[0];
      assert.equal(stream?.codec_name, 'mjpeg');
      assert.equal(stream?.width, 1920);
      assert.equal(stream?.height, 540);
      return `stitched ${stream.width}x${stream.height} MJPEG (${fs.statSync(comparePath).size}B)`;
    });
  } finally {
    await runCmd('agent-browser', ['--session', session, 'close']);
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:taste+inspo+cook',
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
    suite: 'skill:taste+inspo+cook',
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
