#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(REPO_ROOT, 'app', 'dist');
const ROUND = process.argv[2] || 'r01';
const STILLS_DIR = path.join(REPO_ROOT, 'cook', 'stills', ROUND);
const COMPARE_DIR = path.join(REPO_ROOT, 'cook', 'compare', ROUND);
const COPY_LINT = path.join(os.homedir(), '.agents', 'skills', 'design-taste-frontend', 'scripts', 'copy-lint.mjs');
const SIDE_BY_SIDE = path.join(os.homedir(), '.agents', 'skills', 'cook', 'scripts', 'side-by-side.mjs');

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const code = `
      const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
      const dist = ${JSON.stringify(DIST_DIR)};
      const mime = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.json': 'application/json'
      };
      const srv = http.createServer((req, res) => {
        const clean = (req.url || '/').split('?')[0];
        let fp = path.join(dist, clean === '/' ? 'index.html' : clean);
        if (!fp.startsWith(dist) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          fp = path.join(dist, 'index.html');
        }
        res.writeHead(200, { 'Content-Type': mime[path.extname(fp)] || 'application/octet-stream' });
        fs.createReadStream(fp).pipe(res);
      });
      srv.listen(0, '127.0.0.1', () => console.log('READY:' + srv.address().port));
    `;
    const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/READY:(\d+)/);
      if (m) resolve({ child, port: Number(m[1]) });
    });
    child.on('error', reject);
    setTimeout(() => reject(new Error('Static server timed out')), 10000);
  });
}

function ab(session, args) {
  return execFileSync('agent-browser', ['--session', session, ...args], {
    encoding: 'utf8',
    timeout: 45000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('Missing app/dist/index.html — run npm run app:build first.');
  }
  fs.mkdirSync(STILLS_DIR, { recursive: true });
  fs.mkdirSync(COMPARE_DIR, { recursive: true });

  const { child, port } = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${port}/`;
  const session = `herd-cook-${process.pid}`;
  const tmpHtml = path.join(os.tmpdir(), `herd-rendered-${process.pid}.html`);

  try {
    ab(session, ['set', 'viewport', '1440', '900']);
    ab(session, ['open', baseUrl]);
    ab(session, ['wait', '--load', 'networkidle']);
    ab(session, ['wait', '--fn', 'document.fonts && document.fonts.status === "loaded"']);
    ab(session, ['wait', '400']);

    // Measure layout metrics at 1440x900
    const metrics1440 = JSON.parse(
      ab(session, [
        'eval',
        '--json',
        '({ overflowX: document.documentElement.scrollWidth - window.innerWidth, h1: document.querySelector("h1")?.textContent, bodyFont: getComputedStyle(document.body).fontFamily, h1Font: getComputedStyle(document.querySelector("h1")).fontFamily, h1Size: getComputedStyle(document.querySelector("h1")).fontSize })',
      ])
    );

    // Dump rendered DOM for copy-lint
    const renderedHtml = JSON.parse(
      ab(session, ['eval', '--json', '"<!doctype html>\\n" + document.documentElement.outerHTML'])
    ).data.result;
    fs.writeFileSync(tmpHtml, renderedHtml, 'utf8');

    const copyLintOut = execFileSync(process.execPath, [COPY_LINT, tmpHtml, '--kind', 'software'], {
      encoding: 'utf8',
      timeout: 20000,
    }).trim();

    // Run live impeccable detect
    const detectOut = execFileSync('npx', ['--yes', 'impeccable', 'detect', baseUrl], {
      encoding: 'utf8',
      timeout: 90000,
    }).trim();

    // Capture S01 Hero 1440x900
    ab(session, ['screenshot', path.join(STILLS_DIR, 'S01-hero-1440.png')]);

    // Scroll to #vault-map and capture S02
    ab(session, ['eval', 'document.getElementById("vault-map").scrollIntoView({ behavior: "instant" })']);
    ab(session, ['wait', '300']);
    ab(session, ['screenshot', path.join(STILLS_DIR, 'S02-vault-graph-1440.png')]);

    // Scroll to #skills and capture S03
    ab(session, ['eval', 'document.getElementById("skills").scrollIntoView({ behavior: "instant" })']);
    ab(session, ['wait', '300']);
    ab(session, ['screenshot', path.join(STILLS_DIR, 'S03-skills-ledger-1440.png')]);

    // Scroll to #ledger and capture S07
    ab(session, ['eval', 'document.getElementById("ledger").scrollIntoView({ behavior: "instant" })']);
    ab(session, ['wait', '300']);
    ab(session, ['screenshot', path.join(STILLS_DIR, 'S07-ledger-1440.png')]);

    // Full page at 1440x900
    ab(session, ['eval', 'window.scrollTo(0, 0)']);
    ab(session, ['wait', '200']);
    ab(session, ['screenshot', '--full', path.join(STILLS_DIR, 'S06-full-1440.png')]);

    // Interactive check: click Panel 2 Architect node + switch project tab via real agent-browser click
    ab(session, ['eval', 'window.scrollTo(0, 0)']);
    ab(session, ['wait', '150']);
    ab(session, ['click', '[aria-label="Select Panel 2 Architect (Carbon)"]']);
    ab(session, ['eval', 'document.querySelectorAll("[role=tab]")[1]?.click()']);
    const afterClickText = JSON.parse(
      ab(session, ['eval', '--json', 'document.querySelector(".panel-inspector")?.textContent || ""'])
    ).data.result;

    // 1024x768 tablet check
    ab(session, ['set', 'viewport', '1024', '768']);
    ab(session, ['eval', 'window.scrollTo(0, 0)']);
    ab(session, ['wait', '250']);
    const overflow1024 = JSON.parse(
      ab(session, ['eval', '--json', 'document.documentElement.scrollWidth - window.innerWidth'])
    ).data.result;
    ab(session, ['screenshot', path.join(STILLS_DIR, 'S04-tablet-1024.png')]);

    // 390x844 mobile check
    ab(session, ['set', 'viewport', '390', '844']);
    ab(session, ['eval', 'window.scrollTo(0, 0)']);
    ab(session, ['wait', '250']);
    const overflow390 = JSON.parse(
      ab(session, ['eval', '--json', 'document.documentElement.scrollWidth - window.innerWidth'])
    ).data.result;
    ab(session, ['screenshot', path.join(STILLS_DIR, 'S05-mobile-390.png')]);

    // Collect console/page errors
    const errorsOut = ab(session, ['errors', '--json']);

    // Side-by-side Cook compares against inspo refs
    const s1 = path.join(STILLS_DIR, 'S01-hero-1440.png');
    execFileSync(
      process.execPath,
      [SIDE_BY_SIDE, '--out', path.join(COMPARE_DIR, 'hero-vs-unkey.jpg'), path.join(REPO_ROOT, 'cook', 'refs', 'R01-unkey.png'), s1],
      { timeout: 30000 }
    );
    execFileSync(
      process.execPath,
      [SIDE_BY_SIDE, '--out', path.join(COMPARE_DIR, 'hero-vs-turso.jpg'), path.join(REPO_ROOT, 'cook', 'refs', 'R02-turso.png'), s1],
      { timeout: 30000 }
    );

    const summary = {
      round: ROUND,
      metrics1440: metrics1440.data?.result,
      overflow1024,
      overflow390,
      afterClickText: afterClickText.trim(),
      copyLintOut,
      impeccableFindings: detectOut || '0 findings',
      errorsOut,
    };
    fs.writeFileSync(path.join(STILLS_DIR, 'metrics.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    try {
      ab(session, ['close']);
    } catch {
      // Ignore close cleanup failure
    }
    child.kill();
    try {
      fs.unlinkSync(tmpHtml);
    } catch {
      // Ignore temp cleanup
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
