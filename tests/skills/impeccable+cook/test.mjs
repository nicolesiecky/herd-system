#!/usr/bin/env node
/**
 * Pairwise verification suite: `impeccable` + `cook` (agent-browser screenshot + side-by-side.mjs + impeccable detect).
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
const RESULT_PATH = path.join(__dirname, 'latest-result.json');
const SIDE_BY_SIDE = path.join(os.homedir(), '.agents', 'skills', 'cook', 'scripts', 'side-by-side.mjs');
const REF_PNG = path.join(REPO_ROOT, 'tests', 'skills', 'inspo', 'artifacts', 'unkey-hero.png');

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
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-imp-cook-'));
  const session = `imp-cook-${process.pid}-${Date.now()}`;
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
    const url = `http://127.0.0.1:${srv.port}/clean-render.html`;
    const shotPath = path.join(tmpRoot, 'render-1440.png');
    const comparePath = path.join(tmpRoot, 'compare.jpg');

    await runCheck('pair.browser_render_and_screenshot', 'agent-browser captures 1440x900 still with 0 overflow', async () => {
      assert.equal((await runCmd('agent-browser', ['--session', session, 'open', url])).code, 0, 'open failed');
      assert.equal((await runCmd('agent-browser', ['--session', session, 'set', 'viewport', '1440', '900'])).code, 0, 'set viewport failed');
      const evalRes = await runCmd('agent-browser', [
        '--session', session, 'eval',
        'JSON.stringify({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth })',
      ]);
      assert.equal(evalRes.code, 0);
      const metrics = JSON.parse(JSON.parse(evalRes.stdout.trim()));
      assert.ok(metrics.scrollWidth <= metrics.innerWidth);

      const shotRes = await runCmd('agent-browser', ['--session', session, 'screenshot', shotPath]);
      assert.equal(shotRes.code, 0, `screenshot failed: ${shotRes.stderr}`);
      const buf = fs.readFileSync(shotPath);
      assert.ok(buf.length > 10000, `screenshot too small: ${buf.length}B`);
      assert.ok(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
      return `rendered 1440x900 PNG (${buf.length}B, 0px overflow)`;
    });

    await runCheck('pair.cook_side_by_side_compare', 'cook side-by-side.mjs stitches reference and live screenshot', async () => {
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

    await runCheck('pair.impeccable_detect_clean', 'npx impeccable detect finds 0 issues on rendered fixture', async () => {
      const res = await runCmd('npx', ['--yes', 'impeccable', 'detect', url, '--json'], { cwd: FIXTURES_DIR });
      assert.equal(res.code, 0, `impeccable detect exited ${res.code}: ${res.stdout}`);
      const findings = JSON.parse(res.stdout);
      assert.equal(findings.length, 0, `expected 0 findings, got ${JSON.stringify(findings)}`);
      return '0 impeccable detect issues';
    });
  } finally {
    await runCmd('agent-browser', ['--session', session, 'close']);
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:impeccable+cook',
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
    suite: 'skill:impeccable+cook',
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
