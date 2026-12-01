import type { GitCommitRow, PlaybookGroup, UsageSnapshot } from '../types';

interface LedgerSectionProps {
  usage: UsageSnapshot | null;
  playbooks: PlaybookGroup[];
  learnedEntriesCount: number;
  commits: GitCommitRow[];
}

export function LedgerSection({
  usage,
  playbooks,
  learnedEntriesCount,
  commits,
}: LedgerSectionProps) {
  const agy5h = usage?.agy5hUsedPct ?? null;
  const agyWk = usage?.agyWeeklyUsedPct ?? null;
  const agyUnavailable = usage?.agyTelemetryStatus === 'unavailable' || agy5h === null;
  const codex = usage?.codexUsedPct ?? 0;
  const reviewerBackend = usage?.reviewerBackend ?? 'claude';
  const isCodexActive = reviewerBackend === 'codex';
  const codexResetShort = usage?.codexResetsAt ? usage.codexResetsAt.slice(0, 10) : '';
  const agyTokensM = usage ? `${(usage.agyTodayTokens / 1e6).toFixed(1)}M` : '0.0M';

  return (
    <div className="ledger-grid">
      <div className="telemetry-stack">
        <div className="frame-box quota-panel">
          <h3 className="panel-heading">Quota headroom</h3>
          <div className="meter-group">
            <div>
              <div className="meter-row-head">
                <span>Antigravity 5h window</span>
                <span className="mono">
                  {agyUnavailable || agy5h === null ? 'n/a · collector idle' : `${agy5h.toFixed(1)}% used`}
                </span>
              </div>
              <div className={agyUnavailable || agy5h === null ? 'meter-track unavailable' : 'meter-track'}>
                {!agyUnavailable && agy5h !== null && (
                  <div
                    className={agy5h >= 92 ? 'meter-fill exhausted' : 'meter-fill'}
                    style={{ width: `${Math.max(4, agy5h)}%` }}
                  />
                )}
              </div>
              {agyUnavailable && usage && (
                <div className="meter-subnote mono">
                  Today: {agyTokensM} AGY tokens logged locally
                </div>
              )}
            </div>

            <div>
              <div className="meter-row-head">
                <span>Antigravity 7d weekly</span>
                <span className="mono">
                  {agyUnavailable || agyWk === null ? 'n/a · collector idle' : `${agyWk.toFixed(1)}% used`}
                </span>
              </div>
              <div className={agyUnavailable || agyWk === null ? 'meter-track unavailable' : 'meter-track'}>
                {!agyUnavailable && agyWk !== null && (
                  <div className="meter-fill" style={{ width: `${Math.max(4, agyWk)}%` }} />
                )}
              </div>
            </div>

            <div>
              <div className="meter-row-head">
                <span>
                  {isCodexActive
                    ? 'Codex GPT-5.6 Terra'
                    : 'Codex fallback (inactive, exhausted)'}
                </span>
                <span className="mono">
                  {codex.toFixed(1)}%
                  {codexResetShort ? ` · resets ${codexResetShort}` : ' used'}
                </span>
              </div>
              <div className="meter-track">
                <div
                  className={isCodexActive ? 'meter-fill lime' : 'meter-fill exhausted'}
                  style={{ width: `${Math.max(4, codex)}%` }}
                />
              </div>
            </div>

            {usage && (
              <div className="graph-node-readout">
                <span>
                  Pacing: {usage.pacing} · Reviewer: {reviewerBackend}
                </span>
                <span>
                  {agyTokensM} AGY tokens · {usage.codexTodayPrompts} Codex turns
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="frame-box playbook-panel">
          <div className="playbook-head">
            <h3 className="panel-heading" style={{ marginBottom: 0 }}>
              Obsidian playbooks
            </h3>
            <span className="badge-neutral mono">{learnedEntriesCount} entries</span>
          </div>
          <div className="playbook-list">
            {playbooks.map((pb) => (
              <div key={pb.title} className="playbook-item">
                <div className="playbook-title">{pb.title}</div>
                <ul className="playbook-entries">
                  {pb.entries.slice(0, 1).map((entry, idx) => (
                    <li key={idx}>{entry}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="frame-box git-panel projects-table-wrap">
        <h3 className="panel-heading">Multi-agent Git audit log</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>SHA</th>
              <th>Role</th>
              <th>Verdict</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            {commits.slice(0, 7).map((c) => {
              const cleanSubject = c.subject.replace(/^herd\([^)]+\):\s*/i, '');
              return (
                <tr key={c.sha}>
                  <td className="mono">{c.sha}</td>
                  <td>
                    <span className={`role-chip ${c.role}`}>{c.role}</span>
                  </td>
                  <td className="mono">{c.verdict}</td>
                  <td><samp className="git-subject">{cleanSubject}</samp></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
