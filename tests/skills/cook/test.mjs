#!/usr/bin/env node
/**
 * Isolated verification suite for `cook` skill ledger docs & ffmpeg side-by-side comparison generator.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const COOK_DIR = path.join(REPO_ROOT, 'cook');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');
const SIDE_BY_SIDE = path.join(os.homedir(), '.agents', 'skills', 'cook', 'scripts', 'side-by-side.mjs');
const UNKEY_PNG = path.join(REPO_ROOT, 'tests', 'skills', 'inspo', 'artifacts', 'unkey-hero.png');
const TURSO_PNG = path.join(REPO_ROOT, 'tests', 'skills', 'inspo', 'artifacts', 'turso-hero.png');

function runSync(cmd, args) {
  try {
    const stdout = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      code: typeof err.status === 'number' ? err.status : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : String(err.stdout || ''),
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.stderr || ''),
    };
  }
}

async function main() {
  const start = Date.now();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-cook-test-'));
  const checks = [];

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
    await runCheck('cook.brief_shots_rounds_structure', 'cook/BRIEF.md, SHOTS.md, and ROUNDS.md structure valid', () => {
      const brief = fs.readFileSync(path.join(COOK_DIR, 'BRIEF.md'), 'utf8');
      const shots = fs.readFileSync(path.join(COOK_DIR, 'SHOTS.md'), 'utf8');
      const rounds = fs.readFileSync(path.join(COOK_DIR, 'ROUNDS.md'), 'utf8');

      assert.ok(brief.includes('R01-unkey.png') && brief.includes('R02-turso.png'), 'BRIEF.md missing reference PNGs');
      assert.ok(brief.includes('>= 9.0 / 10'), 'BRIEF.md missing >= 9.0 / 10 bar');
      assert.ok(brief.includes('1440x900') && brief.includes('1024x768') && brief.includes('390x844'), 'BRIEF.md missing viewports');

      for (const shot of ['S01-hero-1440.png', 'S02-vault-graph-1440.png', 'S03-skills-ledger-1440.png', 'S04-tablet-1024.png', 'S05-mobile-390.png', 'S06-full-1440.png']) {
        assert.ok(shots.includes(shot), `SHOTS.md missing ${shot}`);
      }
      assert.match(rounds, /# Cook Round Ledger/i);
      return 'verified BRIEF.md (references + 9.0 bar), SHOTS.md (6 shots), and ROUNDS.md';
    });

    await runCheck('cook.side_by_side_ffmpeg_output', 'side-by-side.mjs creates non-blank JPEG with expected dimensions in /tmp', () => {
      assert.ok(fs.existsSync(SIDE_BY_SIDE), `missing ${SIDE_BY_SIDE}`);
      const outJpg = path.join(tmpRoot, 'compare.jpg');
      const sbsRes = runSync('node', [SIDE_BY_SIDE, '--out', outJpg, UNKEY_PNG, TURSO_PNG]);
      assert.equal(sbsRes.code, 0, `side-by-side.mjs failed: ${sbsRes.stderr || sbsRes.stdout}`);
      assert.ok(fs.existsSync(outJpg), 'output JPEG was not created');

      const bytes = fs.readFileSync(outJpg);
      assert.ok(bytes.length > 15000, `JPEG too small (${bytes.length} bytes)`);
      assert.equal(bytes[0], 0xff);
      assert.equal(bytes[1], 0xd8);
      assert.equal(bytes[2], 0xff);

      const probeRes = runSync('ffprobe', [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,codec_name',
        '-of', 'json',
        outJpg,
      ]);
      assert.equal(probeRes.code, 0, `ffprobe failed: ${probeRes.stderr}`);
      const stream = JSON.parse(probeRes.stdout).streams?.[0];
      assert.equal(stream?.codec_name, 'mjpeg');
      assert.equal(stream?.width, 1920, `expected width 1920, got ${stream?.width}`);
      assert.equal(stream?.height, 540, `expected height 540, got ${stream?.height}`);

      const statsRes = runSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error',
        '-i', outJpg,
        '-vf', 'signalstats,metadata=mode=print:file=-',
        '-f', 'null', '-',
      ]);
      assert.equal(statsRes.code, 0, `ffmpeg signalstats failed: ${statsRes.stderr}`);
      const ymin = Number((statsRes.stdout.match(/YMIN=(\d+(?:\.\d+)?)/) || [])[1]);
      const ymax = Number((statsRes.stdout.match(/YMAX=(\d+(?:\.\d+)?)/) || [])[1]);
      assert.ok(Number.isFinite(ymin) && Number.isFinite(ymax) && ymax - ymin > 50, `JPEG appears blank (YMIN=${ymin}, YMAX=${ymax})`);

      return `wrote ${bytes.length}B MJPEG ${stream.width}x${stream.height}, luma range ${ymin}..${ymax}`;
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:cook',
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
    suite: 'skill:cook',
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
