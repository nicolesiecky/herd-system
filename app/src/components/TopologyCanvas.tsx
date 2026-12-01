import { useState } from 'react';
import { Pause, Play, ShieldCheck, Cpu, Terminal, Eye } from 'lucide-react';
import type { LockRow, PanelInfo } from '../types';

interface TopologyCanvasProps {
  panels: PanelInfo[];
  locks: LockRow[];
  generatedAt?: string;
}

const ROLE_CONFIG: Record<
  PanelInfo['role'],
  {
    title: string;
    badge: string;
    fallbackModel: string;
    snippet: string;
    color: string;
  }
> = {
  orchestrator: {
    title: 'Panel 1 Orchestrator (Neon)',
    badge: '1 · ORCHESTRATOR',
    fallbackModel: 'Orchestrator (Neon)',
    snippet: '$ herd-ctl lock acquire --owner neon-internal',
    color: '#4cfad3',
  },
  architect: {
    title: 'Panel 2 Architect (Carbon)',
    badge: '2 · ARCHITECT',
    fallbackModel: 'Gemini 4 Carbon (High)',
    snippet: 'ADR-003.md · Architecture Verdict: SOLID',
    color: '#38bdf8',
  },
  executor: {
    title: 'Panel 3 Executor (Hydrogen)',
    badge: '3 · EXECUTOR',
    fallbackModel: 'Gemini 4 Hydrogen',
    snippet: 'TASK-001..003 · Disjoint suites verified',
    color: '#c9e735',
  },
  reviewer: {
    title: 'Panel 4 Reviewer (Claude 5.5)',
    badge: '4 · REVIEWER',
    fallbackModel: 'Claude Sonnet 5.5 (High)',
    snippet: 'REV-002.md · Independent diff & UI audit',
    color: '#f59e0b',
  },
};

const ROLE_ORDER: PanelInfo['role'][] = [
  'orchestrator',
  'architect',
  'executor',
  'reviewer',
];

export function TopologyCanvas({
  panels,
  locks,
  generatedAt,
}: TopologyCanvasProps) {
  const [selectedRole, setSelectedRole] =
    useState<PanelInfo['role']>('orchestrator');
  const [paused, setPaused] = useState(false);

  const selectedPanel: PanelInfo =
    panels.find((p) => p.role === selectedRole) ||
    panels[0] || {
      role: selectedRole,
      panel: 1,
      terminal: 't1p',
      agent: 'neon',
      model: 'Orchestrator (Neon)',
      status: 'idle',
    };

  const roleMeta = ROLE_CONFIG[selectedRole];
  const activeLockNote =
    locks.length > 0
      ? selectedRole === 'orchestrator'
        ? `${locks[0].owner} holds ${locks[0].paths}`
        : `Workspace lock: ${locks[0].owner} holds ${locks[0].paths}`
      : 'No overlapping locks active';
  const hhmm = generatedAt ? generatedAt.slice(11, 16) : '';
  const windowLabel = hhmm
    ? `Herdr · Herd System · Snapshot ${hhmm} UTC`
    : 'Herdr · Herd System · 2x2 Workspace';

  return (
    <div className={`frame-box topology-frame${paused ? ' topo-paused' : ''}`}>
      <div className="topology-toolbar">
        <div className="win-chrome-left">
          <span className="win-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="topology-title">{windowLabel}</span>
        </div>
        <button
          type="button"
          className="pulse-toggle"
          onClick={() => setPaused((v) => !v)}
          aria-pressed={paused}
        >
          {paused ? (
            <Play size={14} aria-hidden="true" />
          ) : (
            <Pause size={14} aria-hidden="true" />
          )}
          <span>{paused ? 'Resume pulses' : 'Pause pulses'}</span>
        </button>
      </div>

      <div className="herdr-workspace-stage">
        <div className="workspace-grid-2x2">
          {ROLE_ORDER.map((roleKey) => {
            const cfg = ROLE_CONFIG[roleKey];
            const live = panels.find((p) => p.role === roleKey);
            const isSelected = selectedRole === roleKey;
            const statusText = live?.status || 'idle';
            const termId = live?.terminal || `p${ROLE_ORDER.indexOf(roleKey) + 1}`;
            const modelTitle = live?.model || cfg.fallbackModel;

            return (
              <button
                key={roleKey}
                type="button"
                className={`herdr-pane${isSelected ? ' selected' : ''}`}
                style={{ '--pane-accent': cfg.color } as React.CSSProperties}
                aria-label={`Select ${cfg.title}`}
                aria-pressed={isSelected}
                onClick={() => setSelectedRole(roleKey)}
              >
                <div className="herdr-pane-head">
                  <span className="herdr-pane-badge">
                    <span
                      className="herdr-role-dot"
                      style={{ background: cfg.color }}
                      aria-hidden="true"
                    />
                    <span>{cfg.badge}</span>
                  </span>
                  <span className="herdr-pane-term mono">
                    {termId} · {statusText}
                  </span>
                </div>
                <div className="herdr-pane-model">{modelTitle}</div>
                <div className="herdr-pane-line mono">{cfg.snippet}</div>
              </button>
            );
          })}
        </div>

        <div className="workspace-hub-pill mono" aria-hidden="true">
          <span className="hub-pulse-dot" />
          <span>.herd/ + Git · LOCK · SYNC · REVIEW</span>
        </div>
      </div>

      <div className="panel-inspector">
        <div className="inspector-main">
          <div className="inspector-name">
            {selectedRole === 'orchestrator' && (
              <Terminal
                size={15}
                style={{
                  verticalAlign: '-2px',
                  marginRight: 6,
                  color: roleMeta.color,
                }}
                aria-hidden="true"
              />
            )}
            {selectedRole === 'architect' && (
              <ShieldCheck
                size={15}
                style={{
                  verticalAlign: '-2px',
                  marginRight: 6,
                  color: roleMeta.color,
                }}
                aria-hidden="true"
              />
            )}
            {selectedRole === 'executor' && (
              <Cpu
                size={15}
                style={{
                  verticalAlign: '-2px',
                  marginRight: 6,
                  color: roleMeta.color,
                }}
                aria-hidden="true"
              />
            )}
            {selectedRole === 'reviewer' && (
              <Eye
                size={15}
                style={{
                  verticalAlign: '-2px',
                  marginRight: 6,
                  color: roleMeta.color,
                }}
                aria-hidden="true"
              />
            )}
            {roleMeta.title}
          </div>
          <div className="inspector-meta">
            {selectedPanel.terminal} · {selectedPanel.model} · {activeLockNote}
          </div>
        </div>
        <span className="status-pill">
          <span
            className={`status-dot ${
              selectedPanel.status === 'working'
                ? 'working'
                : selectedPanel.status === 'idle'
                  ? ''
                  : 'muted'
            }`}
          />
          {selectedPanel.status}
        </span>
      </div>
    </div>
  );
}
