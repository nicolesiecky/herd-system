export interface PanelInfo {
  role: 'orchestrator' | 'architect' | 'executor' | 'reviewer';
  panel: number;
  terminal: string;
  agent: string;
  model: string;
  status: string;
}

export interface LockRow {
  owner: string;
  task_id: string;
  paths: string;
  acquired_at: string;
  note: string;
}

export interface UsageSnapshot {
  pacing: string;
  reviewerBackend?: string;
  notes?: string[];
  agyTelemetryStatus?: string;
  agy5hUsedPct: number | null;
  agy5hRemainingPct: number | null;
  agyWeeklyUsedPct: number | null;
  agyTodayPrompts: number;
  agyTodayTokens: number;
  codexUsedPct: number;
  codexRemainingPct: number;
  codexResetsAt?: string;
  codexTodayPrompts: number;
}

export interface VaultProject {
  name: string;
  status: string;
  gitBranch: string;
  lastRole: string;
  lastVerdict: string;
  graphNodes: number;
  graphEdges: number;
  updated: string;
  hasHtml: boolean;
}

export interface PlaybookGroup {
  title: string;
  kind: 'lesson' | 'adr' | 'security';
  entries: string[];
}

export interface GraphNode {
  id: string;
  label: string;
  sourceFile: string;
  community: number;
  degree: number;
}

export interface GraphLink {
  source: string;
  target: string;
  relation: string;
}

export interface RepoGraphSlice {
  totalNodes: number;
  totalEdges: number;
  nodes: GraphNode[];
  links: GraphLink[];
  communities?: { id: number; count: number; topLabel: string }[];
}

export interface GitCommitRow {
  sha: string;
  date: string;
  subject: string;
  role: string;
  verdict: string;
  task: string;
}

export interface SuiteMeta {
  name: string;
  category: string;
  path: string;
  hasRunner: boolean;
}

export interface SuiteReportRow {
  name: string;
  path: string;
  passed: number;
  failed: number;
  total: number;
  durationMs: number;
  exitCode: number;
}

export interface TestRunReport {
  generatedAt: string;
  passed: number;
  failed: number;
  total: number;
  passRatePct: number;
  suites: SuiteReportRow[];
}

export interface StudioSnapshot {
  generatedAt: string;
  repoName: string;
  vaultLabel: string;
  panels: PanelInfo[];
  locks: LockRow[];
  usage: UsageSnapshot | null;
  projects: VaultProject[];
  playbooks: PlaybookGroup[];
  learnedEntriesCount: number;
  globalGraph: {
    totalNodes: number;
    totalLinks: number;
    byRepo: Record<string, RepoGraphSlice>;
  };
  commits: GitCommitRow[];
  suites: SuiteMeta[];
  latestReport: TestRunReport | null;
}
