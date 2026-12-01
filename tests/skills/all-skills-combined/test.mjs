#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const APP_DIST = path.join(REPO_ROOT, 'app', 'dist');
const SNAPSHOT_FILE = path.join(REPO_ROOT, 'app', 'src', 'data', 'studio-snapshot.json');
const VAULT_GRAPH_DIR = path.join(
  os.homedir(),
  'Documents',
  'Obsidian Vault',
  '99 - Code Graphs',
  'herd-system'
);
const COPY_LINT = path.join(
  os.homedir(),
  '.agents',
  'skills',
  'design-taste-frontend',
  'scripts',
  'copy-lint.mjs'
);
const SIDE_BY_SIDE = path.join(
  os.homedir(),
  '.agents',
  'skills',
  'cook',
  'scripts',
  'side-by-side.mjs'
);

function startStaticServer(rootDir, defaultFile = 'index.html') {
  return new Promise((resolve, reject) => {
    const code = `
      const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
      const root = ${JSON.stringify(rootDir)};
      const defFile = ${JSON.stringify(defaultFile)};
      const mime = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.json': 'application/json'
      };
      const srv = http.createServer((req, res) => {
        const clean = decodeURIComponent((req.url || '/').split('?')[0]);
        let fp = path.resolve(root, clean === '/' ? defFile : clean.replace(/^\\/+/, ''));
        if (!fp.startsWith(path.resolve(root)) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          fp = path.resolve(root, defFile);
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
    setTimeout(() => reject(new Error(`Server timeout for ${rootDir}`)), 10000);
  });
}

function ab(session, args) {
  return execFileSync('agent-browser', ['--session', session, ...args], {
    encoding: 'utf8',
    timeout: 45000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

const checks = [];
async function record(name, fn) {
  try {
    const detail = await fn();
    checks.push({ name, passed: true, detail: detail || 'ok' });
  } catch (err) {
    checks.push({ name, passed: false, detail: err?.message || String(err) });
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-all-skills-'));

  await record('snapshot_real_studio_data', async () => {
    const tmpSnap = path.join(tmpDir, 'studio-snapshot.json');
    execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, 'app', 'scripts', 'generate-data.mjs'), '--demo', '--out', tmpSnap],
      { encoding: 'utf8', timeout: 20000 }
    );
    const rawSnapText = fs.readFileSync(tmpSnap, 'utf8');
    if (rawSnapText.includes(os.homedir())) {
      throw new Error(`Snapshot leaked host home path (${os.homedir()})`);
    }
    const snap = JSON.parse(rawSnapText);
    if ((snap.panels || []).length !== 4) {
      throw new Error(`Expected 4 panels, got ${(snap.panels || []).length}`);
    }
    for (const p of snap.panels) {
      if ('cwd' in p || 'pane' in p || 'foreground_argv' in p || 'where' in p) {
        throw new Error(`Panel ${p.role} retains host metadata keys: ${Object.keys(p).join(', ')}`);
      }
    }
    if ((snap.projects || []).length < 5) {
      throw new Error(`Expected >=5 Obsidian projects, got ${(snap.projects || []).length}`);
    }
    if ((snap.globalGraph?.totalNodes || 0) < 300) {
      throw new Error(`Expected >=300 global graph nodes, got ${snap.globalGraph?.totalNodes}`);
    }
    const herdHubs = snap.globalGraph?.byRepo?.['herd-system']?.nodes || [];
    if (herdHubs.some((n) => String(n.sourceFile || '').endsWith('.d.ts'))) {
      throw new Error('Filtered globalGraph still contains .d.ts stub nodes in herd-system');
    }
    const herdProj = snap.projects.find((p) => p.name === 'herd-system');
    const herdGlobalCount = snap.globalGraph?.byRepo?.['herd-system']?.totalNodes;
    if (!herdProj || herdProj.graphNodes !== herdGlobalCount) {
      throw new Error(`Projects table count (${herdProj?.graphNodes}) != globalGraph count (${herdGlobalCount})`);
    }
    return `${snap.panels.length} allowlisted panels, ${snap.projects.length} projects, ${snap.globalGraph.totalNodes} authored nodes, zero $HOME leaks`;
  });

  await record('app_tsc_and_vite_build', async () => {
    execFileSync('npm', ['--prefix', path.join(REPO_ROOT, 'app'), 'run', 'build'], {
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, HERD_DEMO_DATA: '1' },
    });
    if (!fs.existsSync(path.join(APP_DIST, 'index.html'))) {
      throw new Error('Missing app/dist/index.html');
    }
    const assetsDir = path.join(APP_DIST, 'assets');
    if (fs.existsSync(assetsDir)) {
      for (const fname of fs.readdirSync(assetsDir)) {
        if (!fname.endsWith('.js')) continue;
        const jsTxt = fs.readFileSync(path.join(assetsDir, fname), 'utf8');
        if (jsTxt.includes(os.homedir())) {
          throw new Error(`Built JS bundle ${fname} leaked host home path (${os.homedir()})`);
        }
      }
    }
    return 'tsc --noEmit & vite build exited 0; zero $HOME leaks in built assets';
  });

  await record('combined_browser_taste_impeccable_inspo_cook', async () => {
    const { child, port } = await startStaticServer(APP_DIST, 'index.html');
    const url = `http://127.0.0.1:${port}/`;
    const session = `herd-combined-${process.pid}`;
    const tmpHtml = path.join(tmpDir, 'rendered.html');
    const heroShot = path.join(tmpDir, 'hero-1440.png');
    const compareJpg = path.join(tmpDir, 'compare-turso.jpg');

    try {
      ab(session, ['set', 'viewport', '1440', '900']);
      ab(session, ['open', url]);
      ab(session, ['wait', '--load', 'networkidle']);
      ab(session, ['wait', '--fn', 'document.fonts && document.fonts.status === "loaded"']);
      ab(session, ['wait', '250']);

      const domCheck = JSON.parse(
        ab(session, [
          'eval',
          '--json',
          '({ dataType: document.documentElement.dataset.type, pageType: document.querySelector("meta[name=page-type]")?.content, siteKind: document.querySelector("meta[name=site-kind]")?.content, overflow1440: document.documentElement.scrollWidth - window.innerWidth, h1: document.querySelector("h1")?.textContent })',
        ])
      ).data.result;

      if (domCheck.dataType !== 'software' || domCheck.pageType !== 'software' || domCheck.siteKind !== 'software') {
        throw new Error(`Invalid software meta attributes: ${JSON.stringify(domCheck)}`);
      }
      if (domCheck.overflow1440 !== 0) {
        throw new Error(`Horizontal overflow at 1440px: ${domCheck.overflow1440}`);
      }

      // Live impeccable detect scan against running app
      const detectOut = execFileSync('npx', ['--yes', 'impeccable', 'detect', url], {
        encoding: 'utf8',
        timeout: 90000,
      }).trim();
      if (detectOut && !/0 anti-patterns|0 findings/i.test(detectOut)) {
        throw new Error(`impeccable detect reported issues:\n${detectOut}`);
      }

      // Copy-lint on rendered HTML
      const renderedHtml = JSON.parse(
        ab(session, ['eval', '--json', '"<!doctype html>\\n" + document.documentElement.outerHTML'])
      ).data.result;
      fs.writeFileSync(tmpHtml, renderedHtml, 'utf8');
      execFileSync(process.execPath, [COPY_LINT, tmpHtml, '--kind', 'software'], {
        encoding: 'utf8',
        timeout: 20000,
      });

      // Capture hero still & build Cook side-by-side against inspo reference
      ab(session, ['screenshot', heroShot]);
      execFileSync(
        process.execPath,
        [SIDE_BY_SIDE, '--out', compareJpg, path.join(REPO_ROOT, 'cook', 'refs', 'R02-turso.png'), heroShot],
        { timeout: 30000 }
      );
      const jpgBuf = fs.readFileSync(compareJpg);
      if (jpgBuf.length < 15000 || jpgBuf[0] !== 0xff || jpgBuf[1] !== 0xd8) {
        throw new Error(`Invalid Cook comparison JPG (${jpgBuf.length} bytes)`);
      }

      // Interactive clicks across Topology node, Vault repo tab, and Skill filter
      ab(session, ['click', '[aria-label="Select Panel 2 Architect (Carbon)"]']);
      const inspText = JSON.parse(
        ab(session, ['eval', '--json', 'document.querySelector(".panel-inspector")?.textContent || ""'])
      ).data.result;
      if (!inspText.includes('Panel 2 Architect')) {
        throw new Error(`Topology interaction failed: ${inspText}`);
      }

      const secondTab = JSON.parse(
        ab(session, ['eval', '--json', 'document.querySelectorAll("#vault-map [role=tab]")[1]?.textContent?.trim() || ""'])
      ).data.result;
      ab(session, ['eval', 'document.querySelectorAll("#vault-map [role=tab]")[1]?.click()']);
      const graphBadge = JSON.parse(
        ab(session, ['eval', '--json', 'document.querySelector("#vault-map .graph-panel .badge-neutral")?.textContent || ""'])
      ).data.result;
      if (!secondTab || !graphBadge.includes(secondTab) || !graphBadge.includes('top ')) {
        throw new Error(`Vault Explorer interaction unexpected: tab=${secondTab}, badge=${graphBadge}`);
      }

      // Tablet 1024 and Mobile 390 responsive checks
      ab(session, ['set', 'viewport', '1024', '768']);
      ab(session, ['wait', '150']);
      const overflow1024 = JSON.parse(
        ab(session, ['eval', '--json', 'document.documentElement.scrollWidth - window.innerWidth'])
      ).data.result;
      if (overflow1024 !== 0) {
        throw new Error(`Horizontal overflow at 1024px: ${overflow1024}`);
      }

      ab(session, ['set', 'viewport', '390', '844']);
      ab(session, ['wait', '150']);
      const overflow390 = JSON.parse(
        ab(session, ['eval', '--json', 'document.documentElement.scrollWidth - window.innerWidth'])
      ).data.result;
      if (overflow390 !== 0) {
        throw new Error(`Horizontal overflow at 390px: ${overflow390}`);
      }

      const errData = JSON.parse(ab(session, ['errors', '--json']));
      const pageErrors = errData?.data?.errors || [];
      if (pageErrors.length > 0) {
        throw new Error(`Browser page errors: ${JSON.stringify(pageErrors)}`);
      }

      return '0 impeccable issues, 0 copy-lint FAIL, 0 overflow (1440/1024/390), interactions + Cook side-by-side OK';
    } finally {
      try {
        ab(session, ['close']);
      } catch {
        // Ignore cleanup failure
      }
      child.kill();
    }
  });

  await record('obsidian_vault_graph_html_browser_render', async () => {
    let graphRoot = VAULT_GRAPH_DIR;
    let graphHtml = path.join(graphRoot, 'graph.html');
    const tempGraphDir = path.join(tmpDir, 'portable-graph');
    if (!fs.existsSync(graphHtml)) {
      const sampleRepo = path.join(tempGraphDir, 'sample-repo');
      const tmpVault = path.join(tempGraphDir, 'vault');
      const starter = path.join(REPO_ROOT, 'system', 'vault-starter');
      fs.mkdirSync(sampleRepo, { recursive: true });
      fs.cpSync(starter, tmpVault, { recursive: true });
      fs.mkdirSync(path.join(sampleRepo, 'src'), { recursive: true });
      fs.writeFileSync(
        path.join(sampleRepo, 'src', 'index.js'),
        'export function routeRequest(id) { return handleAuth(id); }\nexport function handleAuth(id) { return Boolean(id); }\n',
        'utf8'
      );
      execFileSync('git', ['-C', sampleRepo, 'init', '-b', 'main'], { stdio: 'ignore' });
      execFileSync('herd-ctl', ['init', sampleRepo], { stdio: 'ignore' });
      execFileSync('herd-ctl', ['graph-obsidian', '--cwd', sampleRepo, '--vault', tmpVault, '--html', '--no-global'], {
        encoding: 'utf8',
        timeout: 60000,
      });
      graphRoot = path.join(tmpVault, '99 - Code Graphs', 'sample-repo');
      graphHtml = path.join(graphRoot, 'graph.html');
    }
    const { child, port } = await startStaticServer(graphRoot, 'graph.html');
    const url = `http://127.0.0.1:${port}/graph.html`;
    const session = `herd-vault-graph-${process.pid}`;
    const shotOut = path.join(tmpDir, 'obsidian-graph-live.png');

    try {
      ab(session, ['set', 'viewport', '1280', '800']);
      ab(session, ['open', url]);
      ab(session, ['wait', '--load', 'networkidle']);
      ab(session, ['wait', '500']);

      const stats = JSON.parse(
        ab(session, [
          'eval',
          '--json',
          '({ title: document.title, bodyLen: document.body.innerText.length, hasCanvasOrSvg: Boolean(document.querySelector("canvas, svg")) })',
        ])
      ).data.result;
      if (!stats.hasCanvasOrSvg) {
        throw new Error('Obsidian graph.html did not render canvas or svg');
      }

      ab(session, ['screenshot', shotOut]);
      const pngBuf = fs.readFileSync(shotOut);
      if (pngBuf.length < 10000 || !pngBuf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
        throw new Error(`Invalid Obsidian graph screenshot (${pngBuf.length} bytes)`);
      }

      const errData = JSON.parse(ab(session, ['errors', '--json']));
      const pageErrors = errData?.data?.errors || [];
      if (pageErrors.length > 0) {
        throw new Error(`Obsidian graph.html page errors: ${JSON.stringify(pageErrors)}`);
      }
      return `Rendered ${graphHtml} -> ${shotOut} (${pngBuf.length} bytes)`;
    } finally {
      try {
        ab(session, ['close']);
      } catch {
        // Ignore cleanup failure
      }
      child.kill();
    }
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const summary = { suite: 'all-skills-combined', passed, failed, total: checks.length, checks };
  fs.writeFileSync(path.join(__dirname, 'latest-result.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
