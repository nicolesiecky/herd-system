import { useState } from 'react';
import { Menu, X, ArrowDownRight } from 'lucide-react';
import snapshotJson from './data/studio-snapshot.json';
import type { StudioSnapshot } from './types';
import { TopologyCanvas } from './components/TopologyCanvas';
import { VaultExplorer } from './components/VaultExplorer';
import { SkillMatrix } from './components/SkillMatrix';
import { LedgerSection } from './components/LedgerSection';

const snapshot = snapshotJson as StudioSnapshot;

export function App() {
  const [menuOpen, setMenuOpen] = useState(false);

  const testSummary = snapshot.latestReport
    ? `${snapshot.latestReport.passed}/${snapshot.latestReport.total} passed`
    : `${snapshot.suites.length} suites active`;
  const errorPanels = snapshot.panels.filter((p) => p.status === 'error').length;
  const blockedPanels = snapshot.panels.filter((p) => p.status === 'blocked').length;
  const workingPanels = snapshot.panels.filter((p) => p.status === 'working').length;
  const idlePanels = snapshot.panels.filter((p) => p.status === 'idle').length;
  const donePanels = snapshot.panels.filter((p) => p.status === 'done').length;
  const knownPanels = errorPanels + blockedPanels + workingPanels + idlePanels + donePanels;
  const otherPanels = Math.max(0, snapshot.panels.length - knownPanels);
  const panelSummaryParts = [
    errorPanels > 0 ? `${errorPanels} error` : null,
    blockedPanels > 0 ? `${blockedPanels} blocked` : null,
    workingPanels > 0 ? `${workingPanels} active` : null,
    idlePanels > 0 ? `${idlePanels} idle` : null,
    donePanels > 0 ? `${donePanels} done` : null,
    otherPanels > 0 ? `${otherPanels} standby` : null,
  ].filter(Boolean);
  const panelStatusSummary =
    panelSummaryParts.length > 0
      ? panelSummaryParts.join(' · ')
      : `${snapshot.panels.length} mapped`;
  const authoredTotal = snapshot.globalGraph.totalNodes.toLocaleString('en-US');
  const snapshotStamp = `${snapshot.generatedAt.slice(0, 10)} ${snapshot.generatedAt.slice(11, 16)} UTC`;
  const latestSha = snapshot.commits[0]?.sha || 'main';

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <header className="site-header">
        <div className="wrap header-inner">
          <a className="brand-link" href="#topology" onClick={() => setMenuOpen(false)}>
            <span className="brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span>Herd Control Plane</span>
          </a>

          <nav
            id="primary-nav"
            className={`nav-links${menuOpen ? ' open' : ''}`}
            aria-label="Primary navigation"
          >
            <a className="nav-link" href="#topology" onClick={() => setMenuOpen(false)}>
              Topology
            </a>
            <a className="nav-link" href="#vault-map" onClick={() => setMenuOpen(false)}>
              Vault graphs
            </a>
            <a className="nav-link" href="#skills" onClick={() => setMenuOpen(false)}>
              Skill matrix
            </a>
            <a className="nav-link" href="#ledger" onClick={() => setMenuOpen(false)}>
              Git ledger
            </a>
          </nav>

          <div className="header-actions">
            <a className="btn btn-primary btn-compact" href="#skills">
              See test matrix
            </a>
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              aria-controls="primary-nav"
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content">
        <section id="topology" className="hero-section band-base">
          <div className="wrap hero-grid">
            <div className="hero-copy">
              <h1>
                4-panel AI orchestration for{' '}
                <span className="hero-accent">local repos</span>
              </h1>
              <p className="hero-lead">
                Neon plans work under file locks, Carbon High audits architecture, Hydrogen runs
                disjoint tasks, and Claude 5.5 reviews every diff across{' '}
                {snapshot.projects.length} projects in the Obsidian vault and{' '}
                {authoredTotal} authored code-graph nodes.
              </p>

              <div className="hero-cta-row">
                <a className="btn btn-primary" href="#vault-map">
                  <span>Open code map</span>
                  <ArrowDownRight size={17} aria-hidden="true" />
                </a>
                <a className="btn btn-secondary" href="#ledger">
                  Inspect Git ledger
                </a>
              </div>

              <div className="spec-strip">
                <div>
                  <span className="spec-label">Studio panels</span>
                  <span className="spec-value">{panelStatusSummary}</span>
                </div>
                <div>
                  <span className="spec-label">Authored graph</span>
                  <span className="spec-value">{authoredTotal} nodes</span>
                </div>
                <div>
                  <span className="spec-label">Verification bar</span>
                  <span className="spec-value">{testSummary}</span>
                </div>
              </div>
            </div>

            <TopologyCanvas
              panels={snapshot.panels}
              locks={snapshot.locks}
              generatedAt={snapshot.generatedAt}
            />
          </div>

          <div className="wrap">
            <div className="hero-contract-bar">
              <div className="contract-cmds">
                <span>herd-ctl bootstrap</span>
                <span>herd-ctl lock</span>
                <span>herd-ctl dispatch-review</span>
                <span>herd-ctl memory sync</span>
              </div>
              <span className="contract-meta mono">
                HEAD {latestSha} · {snapshotStamp}
              </span>
            </div>
          </div>
        </section>

        <section id="vault-map" className="section-block band-alt">
          <div className="wrap">
            <div className="section-head">
              <div>
                <h2>Obsidian vault and code graphs</h2>
                <p className="section-sub">
                  Switch repositories indexed in Global Graphify to inspect architectural hubs,
                  branches, and synchronized project notes.
                </p>
              </div>
              <span className="badge-neutral mono">
                {snapshot.vaultLabel} · {snapshot.projects.length} projects
              </span>
            </div>

            <VaultExplorer
              projects={snapshot.projects}
              byRepo={snapshot.globalGraph.byRepo}
              totalGlobalNodes={snapshot.globalGraph.totalNodes}
              totalGlobalLinks={snapshot.globalGraph.totalLinks}
            />
          </div>
        </section>

        <section id="skills" className="section-block band-base">
          <div className="wrap">
            <div className="section-head">
              <div>
                <h2>Skill and system test matrix</h2>
                <p className="section-sub">
                  Isolated, pairwise, and full-stack test runners covering UI design gates,
                  Obsidian bases, lock invariants, and multi-agent commits.
                </p>
              </div>
              <span className="badge-pass mono">{testSummary}</span>
            </div>

            <SkillMatrix suites={snapshot.suites} report={snapshot.latestReport} />
          </div>
        </section>

        <section id="ledger" className="section-block band-alt">
          <div className="wrap">
            <div className="section-head">
              <div>
                <h2>Quota pacing and multi-agent commits</h2>
                <p className="section-sub">
                  Session headroom from Omarchy telemetry alongside role-tagged commits from
                  Neon, Carbon High, Hydrogen, and Claude 5.5.
                </p>
              </div>
            </div>

            <LedgerSection
              usage={snapshot.usage}
              playbooks={snapshot.playbooks}
              learnedEntriesCount={snapshot.learnedEntriesCount}
              commits={snapshot.commits}
            />
          </div>
        </section>
      </main>

      <footer className="closing">
        <div className="wrap footer-grid">
          <div>
            <p className="footer-title">Herd System Control Plane</p>
            <p className="footer-meta">
              Workspace: {snapshot.repoName} · Snapshot {snapshotStamp}
            </p>
          </div>
          <div className="footer-links">
            <a className="nav-link" href="#topology">
              Topology
            </a>
            <a className="nav-link" href="#vault-map">
              Vault graphs
            </a>
            <a className="nav-link" href="#skills">
              Skill matrix
            </a>
            <a className="nav-link" href="#ledger">
              Git ledger
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}
export default App;
