import { useMemo, useRef, useState } from 'react';
import type { GraphNode, RepoGraphSlice, VaultProject } from '../types';

interface VaultExplorerProps {
  projects: VaultProject[];
  byRepo: Record<string, RepoGraphSlice>;
  totalGlobalNodes: number;
  totalGlobalLinks: number;
}

const COMMUNITY_COLORS = ['#4cfad3', '#c9e735', '#38bdf8', '#f59e0b', '#cbd5e1'];

interface PositionedNode extends GraphNode {
  x: number;
  y: number;
  r: number;
  color: string;
  tier: 'center' | 'inner' | 'outer';
}

function formatGraphLabel(raw: string, maxLen: number): string {
  const stripped = raw.replace(/\.(mjs|cjs|tsx|ts|jsx|js|py|md)$/i, '');
  if (stripped.length <= maxLen) return stripped;
  const cut = stripped.slice(0, maxLen - 1).replace(/[._\-\s/]+$/, '');
  return `${cut}…`;
}

function quadCurvePath(a: PositionedNode, b: PositionedNode): string {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(20, len * 0.11);
  const cx = mx - (dy / len) * bend;
  const cy = my + (dx / len) * bend;
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

function getLabelPlacement(node: PositionedNode): {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
} {
  if (node.tier === 'center') {
    return { x: node.x, y: node.y - node.r - 10, anchor: 'middle' };
  }
  if (Math.abs(node.x - 360) < 34) {
    return {
      x: node.x,
      y: node.y < 198 ? node.y - node.r - 10 : node.y + node.r + 18,
      anchor: 'middle',
    };
  }
  if (node.x < 175) {
    return { x: node.x + node.r + 9, y: node.y + 4, anchor: 'start' };
  }
  if (node.x > 545) {
    return { x: node.x - node.r - 9, y: node.y + 4, anchor: 'end' };
  }
  if (node.x < 360) {
    return { x: node.x - node.r - 10, y: node.y + 4, anchor: 'end' };
  }
  return { x: node.x + node.r + 10, y: node.y + 4, anchor: 'start' };
}

export function VaultExplorer({
  projects,
  byRepo,
  totalGlobalNodes,
  totalGlobalLinks,
}: VaultExplorerProps) {
  const defaultProject = projects[0]?.name || Object.keys(byRepo)[0] || '';
  const [selectedRepo, setSelectedRepo] = useState<string>(defaultProject);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const slice = byRepo[selectedRepo] || {
    totalNodes: 0,
    totalEdges: 0,
    nodes: [],
    links: [],
    communities: [],
  };

  const { positioned, nodeMap } = useMemo(() => {
    const cx = 360;
    const cy = 198;
    const raw = slice.nodes.slice(0, 28);
    const innerCount = Math.min(7, Math.max(0, raw.length - 1));
    const outerRaw = raw.slice(1 + innerCount).sort((a, b) => a.community - b.community);
    const ordered = [...raw.slice(0, 1 + innerCount), ...outerRaw];
    const outerCount = Math.max(0, ordered.length - 1 - innerCount);

    const list: PositionedNode[] = ordered.map((n, idx) => {
      let x = cx;
      let y = cy;
      let tier: PositionedNode['tier'] = 'center';
      if (idx > 0 && idx <= innerCount) {
        tier = 'inner';
        const angle = -Math.PI / 2 + ((idx - 1) * 2 * Math.PI) / innerCount;
        x = cx + Math.cos(angle) * 142;
        y = cy + Math.sin(angle) * 88;
      } else if (idx > innerCount) {
        tier = 'outer';
        const oIdx = idx - 1 - innerCount;
        const angle = (oIdx * 2 * Math.PI) / Math.max(1, outerCount) + 0.14;
        x = cx + Math.cos(angle) * 294;
        y = cy + Math.sin(angle) * 158;
      }
      const r = idx === 0 ? 15 : tier === 'inner' ? 8.5 : 5.5;
      const color = COMMUNITY_COLORS[Math.abs(n.community) % COMMUNITY_COLORS.length];
      return { ...n, x, y, r, color, tier };
    });
    const map = new Map(list.map((n) => [n.id, n]));
    return { positioned: list, nodeMap: map };
  }, [slice]);

  const focusedNode =
    (activeNodeId && nodeMap.get(activeNodeId)) || positioned[0] || null;

  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    if (!focusedNode) return set;
    set.add(focusedNode.id);
    for (const l of slice.links) {
      if (l.source === focusedNode.id) set.add(l.target);
      if (l.target === focusedNode.id) set.add(l.source);
    }
    return set;
  }, [focusedNode, slice.links]);

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (projects.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % projects.length;
    else if (e.key === 'ArrowLeft')
      nextIdx = (idx - 1 + projects.length) % projects.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = projects.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      setSelectedRepo(projects[nextIdx].name);
      setActiveNodeId(null);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div>
      <div className="tab-bar" role="tablist" aria-label="Indexed repositories">
        {projects.map((p, idx) => {
          const isSelected = p.name === selectedRepo;
          return (
            <button
              key={p.name}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`vault-tab-${p.name}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls="vault-tabpanel"
              tabIndex={isSelected ? 0 : -1}
              className={`tab-btn${isSelected ? ' active' : ''}`}
              onClick={() => {
                setSelectedRepo(p.name);
                setActiveNodeId(null);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>

      <div
        id="vault-tabpanel"
        role="tabpanel"
        aria-labelledby={`vault-tab-${selectedRepo}`}
        className="explorer-grid"
      >
        <div className="frame-box graph-panel">
          <div className="topology-toolbar">
            <span className="topology-title">
              Global Graphify · {totalGlobalNodes.toLocaleString('en-US')} nodes ·{' '}
              {totalGlobalLinks.toLocaleString('en-US')} edges
            </span>
            <span className="badge-neutral">
              {selectedRepo} · top {positioned.length} hubs
            </span>
          </div>

          <div className="graph-canvas-wrap">
            <svg
              className="graph-svg"
              viewBox="0 0 720 396"
              role="img"
              aria-label={`Interactive Graphify code map for ${selectedRepo}`}
            >
              <ellipse
                cx="360"
                cy="198"
                rx="142"
                ry="88"
                fill="none"
                stroke="#18222e"
                strokeDasharray="3 6"
              />
              <ellipse
                cx="360"
                cy="198"
                rx="294"
                ry="158"
                fill="none"
                stroke="#141c26"
                strokeDasharray="3 6"
              />

              {slice.links.map((link, i) => {
                const a = nodeMap.get(link.source);
                const b = nodeMap.get(link.target);
                if (!a || !b) return null;
                const hot =
                  focusedNode &&
                  (link.source === focusedNode.id || link.target === focusedNode.id);
                return (
                  <path
                    key={`${link.source}-${link.target}-${i}`}
                    d={quadCurvePath(a, b)}
                    fill="none"
                    stroke={hot ? '#4cfad3' : '#253344'}
                    strokeOpacity={hot ? 0.88 : 0.42}
                    strokeWidth={hot ? 1.65 : 1}
                  />
                );
              })}

              {positioned.map((node, idx) => {
                const isSelected = focusedNode?.id === node.id;
                const isRelated = connectedIds.has(node.id);
                return (
                  <g
                    key={node.id}
                    style={{ cursor: 'pointer' }}
                    role="button"
                    tabIndex={0}
                    aria-label={`Inspect symbol ${node.label}`}
                    onClick={() => setActiveNodeId(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveNodeId(node.id);
                      }
                    }}
                  >
                    {idx === 0 && (
                      <>
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r="24"
                          fill="none"
                          stroke="#4cfad3"
                          strokeOpacity="0.26"
                          strokeWidth="1.2"
                        />
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r="36"
                          fill="none"
                          stroke="#4cfad3"
                          strokeOpacity="0.1"
                          strokeWidth="1"
                        />
                      </>
                    )}
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={isSelected ? node.r + 3 : node.r}
                      fill={node.color}
                      fillOpacity={focusedNode && !isRelated && !isSelected ? 0.34 : 0.94}
                      stroke={isSelected ? '#f3f6f9' : '#090b0d'}
                      strokeWidth={isSelected ? 2 : 1.3}
                    />
                  </g>
                );
              })}

              <g pointerEvents="none">
                {positioned.map((node, idx) => {
                  const isSelected = focusedNode?.id === node.id;
                  if (idx > 7 && !isSelected) return null;
                  const labelPos = getLabelPlacement(node);
                  const cleanLabel = formatGraphLabel(node.label, 20);
                  return (
                    <text
                      key={`lbl-${node.id}`}
                      x={labelPos.x}
                      y={labelPos.y}
                      textAnchor={labelPos.anchor}
                      fill={isSelected ? '#f3f6f9' : '#cad4df'}
                      fontSize={isSelected || idx === 0 ? '12.5' : '12'}
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight={idx === 0 || isSelected ? '600' : '400'}
                      paintOrder="stroke"
                      stroke="#0b0e12"
                      strokeWidth="5"
                      strokeLinejoin="round"
                    >
                      {cleanLabel}
                    </text>
                  );
                })}
              </g>
            </svg>
          </div>

          {slice.communities && slice.communities.length > 0 && (
            <div className="cluster-legend">
              {slice.communities.map((comm) => {
                const color =
                  COMMUNITY_COLORS[Math.abs(comm.id) % COMMUNITY_COLORS.length];
                return (
                  <span key={comm.id} className="cluster-item">
                    <span
                      className="cluster-dot"
                      style={{ background: color }}
                      aria-hidden="true"
                    />
                    <span className="cluster-name">
                      {formatGraphLabel(comm.topLabel, 22)}
                    </span>
                    <span className="cluster-count mono">{comm.count}</span>
                  </span>
                );
              })}
            </div>
          )}

          <div className="graph-node-readout">
            <span>
              Symbol:{' '}
              <strong style={{ color: '#f3f6f9' }}>
                {focusedNode ? focusedNode.label : 'None selected'}
              </strong>
            </span>
            <span>
              {focusedNode
                ? `${focusedNode.sourceFile || 'root'} · community ${focusedNode.community} · ${focusedNode.degree} links`
                : 'Select a hub node'}
            </span>
          </div>
        </div>

        <div className="frame-box projects-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Branch</th>
                <th>Nodes</th>
                <th>Edges</th>
                <th>Synced</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => {
                const dateShort = p.updated ? p.updated.slice(5, 10) : 'synced';
                return (
                  <tr
                    key={p.name}
                    className={p.name === selectedRepo ? 'selected-row' : undefined}
                    onClick={() => {
                      setSelectedRepo(p.name);
                      setActiveNodeId(null);
                    }}
                  >
                    <td className="cell-primary">{p.name}</td>
                    <td className="mono">{p.gitBranch}</td>
                    <td className="mono">{p.graphNodes.toLocaleString('en-US')}</td>
                    <td className="mono">{p.graphEdges.toLocaleString('en-US')}</td>
                    <td className="mono synced-cell">
                      <span
                        className="synced-pill"
                        title={
                          p.hasHtml
                            ? `Synced ${dateShort} (HTML graph exported)`
                            : `Synced ${dateShort}`
                        }
                      >
                        {p.hasHtml && <span className="html-dot" aria-hidden="true" />}
                        <span>{dateShort}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
