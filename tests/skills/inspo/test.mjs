#!/usr/bin/env node
/**
 * Isolated verification suite for `inspo` MCP design reference artifacts and token alignment.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const ARTIFACTS_DIR = path.join(__dirname, 'artifacts');
const RESULT_PATH = path.join(__dirname, 'latest-result.json');
const APP_CSS_PATH = path.join(REPO_ROOT, 'app', 'src', 'styles', 'app.css');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngInfo(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length > 20000, `PNG ${path.basename(filePath)} unexpectedly small: ${buf.length} bytes`);
  assert.ok(buf.subarray(0, 8).equals(PNG_MAGIC), `PNG ${path.basename(filePath)} invalid 8-byte signature`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `PNG ${path.basename(filePath)} missing IHDR`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  assert.ok(width >= 100 && height >= 100, `PNG ${path.basename(filePath)} invalid dimensions ${width}x${height}`);
  return { bytes: buf.length, width, height };
}

async function main() {
  const start = Date.now();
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

  let unkeyJson = null;
  let tursoJson = null;

  await runCheck('inspo.json_artifacts_valid', 'recommend.json, unkey-com.json, and turso-tech.json parse cleanly', () => {
    const rec = JSON.parse(fs.readFileSync(path.join(ARTIFACTS_DIR, 'recommend.json'), 'utf8'));
    unkeyJson = JSON.parse(fs.readFileSync(path.join(ARTIFACTS_DIR, 'unkey-com.json'), 'utf8'));
    tursoJson = JSON.parse(fs.readFileSync(path.join(ARTIFACTS_DIR, 'turso-tech.json'), 'utf8'));

    assert.ok(Array.isArray(rec.exemplars) && rec.exemplars.length >= 4, 'recommend.json missing exemplars');
    assert.ok(rec.evidence?.anchors?.includes('#4cfad3'), 'recommend.json missing #4cfad3 anchor');
    assert.equal(unkeyJson.slug, 'unkey-com');
    assert.equal(unkeyJson.mode, 'dark');
    assert.ok(unkeyJson.palette.includes('#c9e735'), 'unkey-com.json missing #c9e735');
    assert.equal(tursoJson.slug, 'turso-tech');
    assert.equal(tursoJson.mode, 'dark');
    assert.ok(tursoJson.palette.includes('#4cfad3'), 'turso-tech.json missing #4cfad3');
    return `recommend (${rec.exemplars.length} exemplars), unkey-com (${unkeyJson.palette[0]}), turso-tech (${tursoJson.palette[0]})`;
  });

  await runCheck('inspo.markdown_design_systems', 'unkey-design-system.md and turso-design-system.md document tokens', () => {
    const unkeyMd = fs.readFileSync(path.join(ARTIFACTS_DIR, 'unkey-design-system.md'), 'utf8');
    const tursoMd = fs.readFileSync(path.join(ARTIFACTS_DIR, 'turso-design-system.md'), 'utf8');
    assert.ok(unkeyMd.includes('#c9e735') && unkeyMd.includes('Inter') && unkeyMd.includes('JetBrains Mono'));
    assert.ok(tursoMd.includes('#4cfad3') && tursoMd.includes('#2c8c7c') && tursoMd.includes('Inter'));
    return 'verified unkey-design-system.md and turso-design-system.md tokens';
  });

  await runCheck('inspo.png_signatures_and_sizes', 'unkey-hero.png and turso-hero.png have valid PNG headers & dimensions', () => {
    const u = readPngInfo(path.join(ARTIFACTS_DIR, 'unkey-hero.png'));
    const t = readPngInfo(path.join(ARTIFACTS_DIR, 'turso-hero.png'));
    return `unkey-hero=${u.width}x${u.height} (${u.bytes}B), turso-hero=${t.width}x${t.height} (${t.bytes}B)`;
  });

  await runCheck('inspo.app_css_token_alignment', 'app/src/styles/app.css aligns with inspo palette (#4cfad3, #c9e735, #090b0d)', () => {
    assert.ok(fs.existsSync(APP_CSS_PATH), `missing ${APP_CSS_PATH}`);
    const css = fs.readFileSync(APP_CSS_PATH, 'utf8').toLowerCase();
    for (const token of ['#4cfad3', '#c9e735', '#090b0d']) {
      assert.ok(css.includes(token), `app.css missing inspo token ${token}`);
    }
    assert.ok(tursoJson.palette.includes('#4cfad3') && unkeyJson.palette.includes('#c9e735'));
    return 'matched #4cfad3, #c9e735, #090b0d between inspo artifacts and app/src/styles/app.css';
  });

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = {
    suite: 'skill:inspo',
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
    suite: 'skill:inspo',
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
