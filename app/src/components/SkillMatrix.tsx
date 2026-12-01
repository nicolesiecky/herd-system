import { useRef, useState } from 'react';
import type { SuiteMeta, TestRunReport } from '../types';

interface SkillMatrixProps {
  suites: SuiteMeta[];
  report: TestRunReport | null;
}

const SUITE_DETAILS: Record<string, { scope: string; tools: string[] }> = {
  impeccable: {
    scope: 'Validates anti-pattern detection against deliberate flaw fixtures and clean build output.',
    tools: ['npx impeccable detect', 'Zero-error component gate', 'Contrast and craft rules'],
  },
  'design-taste-frontend': {
    scope: 'Checks meta page-type tags, copy-lint discipline, equal edges, and Chromium multi-width layout.',
    tools: ['copy-lint.mjs', 'Chromium headless viewport checks', '1440 / 1024 / 768 / 390 layout'],
  },
  inspo: {
    scope: 'Verifies live inspo MCP responses, palette tokens, macrostructure picks, and reference PNG captures.',
    tools: ['inspo recommend + get_screen', 'Token fidelity checks', 'Captured reference stills'],
  },
  cook: {
    scope: 'Verifies cook BRIEF/SHOTS/ROUNDS ledgers and side-by-side image generation via ffmpeg.',
    tools: ['side-by-side.mjs', 'ffmpeg image entropy checks', 'Multi-round rubric logging'],
  },
  'impeccable+taste': {
    scope: 'Proves a single UI surface clears both impeccable detect and design-taste-frontend checks.',
    tools: ['impeccable detect', 'copy-lint.mjs', 'Chromium geometry verification'],
  },
  'impeccable+inspo': {
    scope: 'Confirms tokens pulled from inspo exemplars align with zero impeccable craft violations.',
    tools: ['inspo DESIGN.md tokens', 'CSS token alignment check', 'impeccable detect'],
  },
  'impeccable+cook': {
    scope: 'Runs rendered still comparison together with automated impeccable anti-pattern scanning.',
    tools: ['Chromium still capture', 'cook side-by-side.mjs', 'impeccable detect'],
  },
  'taste+inspo+cook': {
    scope: 'Validates the three-step visual workflow from inspo study through taste layout to cook comparison.',
    tools: ['inspo reference pack', 'design-taste-frontend lint', 'cook side-by-side comparison'],
  },
  'all-skills-combined': {
    scope: 'Full production integration test across built app/, agent-browser, Chromium, Obsidian graph.html, and Cook compares.',
    tools: ['vite build + tsc', 'agent-browser interactions', 'impeccable + copy-lint + cook'],
  },
  'system-orchestration': {
    scope: 'Tests herd-ctl CLI, atomic locks, reviewer Git restrictions, worktrees, queue pacing, and parity.',
    tools: ['py_compile + bash check-parity.sh', 'fcntl lock overlap block', '$HOME safety guards'],
  },
  'obsidian-vault-graphify': {
    scope: 'Verifies Studio Vault Bases YAML, graph.json color groups, Global Graphify recall, and codebase-memory-mcp.',
    tools: ['YAML + JSON validation', 'graphify global list/query', 'Isolated memory learn/sync test'],
  },
  'live-4panel-agents': {
    scope: 'Checks live 4-panel Herd System session, Carbon/Argon arch reports, Hydrogen tasks, and role-tagged commits.',
    tools: ['herd-ctl status --space', 'Lock conflict exit-2 proof', '4-role Git trailer verification'],
  },
};

const FILTERS = [
  { id: 'all', label: 'All suites' },
  { id: 'core-system', label: 'Core system' },
  { id: 'memory-vault', label: 'Vault & graph' },
  { id: 'multi-agent', label: 'Live panels' },
  { id: 'isolated', label: 'Isolated skills' },
  { id: 'pairwise', label: 'Pairwise' },
  { id: 'full-stack', label: 'Combined app' },
];

export function SkillMatrix({ suites, report }: SkillMatrixProps) {
  const [filter, setFilter] = useState('all');
  const [selectedName, setSelectedName] = useState(
    suites[0]?.name || 'all-skills-combined'
  );
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const visible =
    filter === 'all' ? suites : suites.filter((s) => s.category === filter);

  const activeSuite =
    visible.find((s) => s.name === selectedName) || visible[0] || suites[0];

  const reportRow = report?.suites.find((r) => r.name === activeSuite?.name);
  const detail = (activeSuite && SUITE_DETAILS[activeSuite.name]) || {
    scope: 'Automated verification runner under tests/.',
    tools: ['Node test runner', 'Structured JSON reporting'],
  };

  const handleFilterKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % FILTERS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + FILTERS.length) % FILTERS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = FILTERS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      setFilter(FILTERS[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div>
      <div className="tab-bar" role="tablist" aria-label="Filter verification suites">
        {FILTERS.map((f, idx) => {
          const isSelected = filter === f.id;
          return (
            <button
              key={f.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`skill-tab-${f.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls="skill-tabpanel"
              tabIndex={isSelected ? 0 : -1}
              className={`tab-btn${isSelected ? ' active' : ''}`}
              onClick={() => setFilter(f.id)}
              onKeyDown={(e) => handleFilterKeyDown(e, idx)}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      <div
        id="skill-tabpanel"
        role="tabpanel"
        aria-labelledby={`skill-tab-${filter}`}
        className="matrix-grid"
      >
        <div className="frame-box projects-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Suite</th>
                <th>Category</th>
                <th>Runner</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((suite) => {
                const row = report?.suites.find((r) => r.name === suite.name);
                const statusLabel = row
                  ? `${row.passed}/${row.total} passed`
                  : suite.hasRunner
                    ? 'Ready'
                    : 'Pending';
                const passedAll = row ? row.failed === 0 : false;
                return (
                  <tr
                    key={suite.name}
                    className={activeSuite?.name === suite.name ? 'selected-row' : undefined}
                    onClick={() => setSelectedName(suite.name)}
                  >
                    <td className="cell-primary">{suite.name}</td>
                    <td>{suite.category}</td>
                    <td className="mono">{suite.path}</td>
                    <td>
                      <span className={passedAll ? 'badge-pass' : 'badge-neutral'}>
                        {statusLabel}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <aside className="frame-box suite-detail-card" aria-live="polite">
          <h3>{activeSuite ? activeSuite.name : 'Suite details'}</h3>
          <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: '0.93rem' }}>
            {detail.scope}
          </p>
          <ul className="detail-list">
            {detail.tools.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="graph-node-readout">
            <span>Path</span>
            <span className="mono">{activeSuite?.path || '-'}</span>
          </div>
          {reportRow && (
            <div className="graph-node-readout">
              <span>Last run</span>
              <span className="mono">
                {reportRow.passed}/{reportRow.total} checks · {reportRow.durationMs}ms
              </span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
