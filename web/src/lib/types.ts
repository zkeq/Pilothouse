export type Status = "ok" | "warn" | "down" | "unknown";

export interface Project {
  id: string;
  name: string;
  description: string;
  tags: string[];
  color: string;
  order: number;
  memory: string;
  memorySources: { path: string; serverId?: string; bytes: number; loadedAt: string }[] | null;
  ingestToken?: string;
  createdAt: string;
  updatedAt: string;
}

export type ResourceMetric = {metric: string; label: string; unit: string; agg?: string};
export interface Resource {
  detail?: { title?: string; metrics?: ResourceMetric[] };
  id: string;
  projectIds: string[];
  kind: string;
  provider: string;
  name: string;
  endpoint: string;
  serverId?: string;
  container?: string;
  upstream?: string;
  meta: Record<string, string> | null;
  notes: string;
}

export interface CollectorBrief {
  id: string;
  name: string;
  type: string;
  resourceId?: string;
  status: Status;
  message: string;
  lastRun?: string;
}

export interface Collector extends CollectorBrief {
  projectId: string;
  interval: number;
  enabled: boolean;
  metricPrefix: string;
  config: Record<string, string>;
  lastStatus: Status;
  lastMessage: string;
  lastData?: ServerMonitor["lastData"];
  lastDurationMs: number;
  lastValues: Record<string, number> | null;
  failCount: number;
}

export interface Point {
  t: number;
  v: number;
}

export interface Widget {
  id: string;
  updatedAt?: string;
  projectId: string;
  title: string;
  type: string;
  size: "sm" | "md" | "lg" | "xl";
  pinned: boolean;
  order: number;
  config: Record<string, any>;
  data: Record<string, any>;
}

export interface Task {
  id: string;
  projectId: string;
  externalId: string;
  name: string;
  group: string;
  status: "queued" | "running" | "success" | "failed" | "cancelled";
  progress: number;
  message: string;
  startedAt?: string;
  finishedAt?: string;
  updatedAt: string;
}

export interface Alert {
  failedProbes?: string[];
  deliveries?: Array<{
    at: string;
    channel?: string;
    phase: "firing" | "resolved";
    status: "accepted" | "skipped" | "filtered" | "unconfirmed";
    messageId?: string;
  }>;
  id: string;
  projectId: string;
  source: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  status: "firing" | "acked" | "resolved";
  count: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

export interface Activity {
  id: string;
  projectId: string;
  kind: string;
  text: string;
  at: string;
}

export interface ProjectSummary {
  project: Project;
  status: Status;
  resources: Resource[];
  collectors: CollectorBrief[];
  openAlerts: number;
  tasks24h: Record<string, number>;
  pinned: Widget[];
  lastActivity?: Activity;
}

export interface OverviewRow extends ProjectSummary {
  pinnedData: Widget[];
}

export interface Overview {
  kpi: {
    projects: number;
    projectStatus: Record<string, number>;
    servers: number;
    serverStatus: Record<string, number>;
    openAlerts: number;
    criticalAlerts: number;
    tasks24h: Record<string, number>;
    collectors: Record<string, number>;
  };
  projects: OverviewRow[];
  board: Widget[];
  activity: Activity[];
  alerts: Alert[];
  servers: { id: string; name: string; status: Status; host: string }[];
}

export interface AlertRule {
  id: string;
  projectId: string;
  name: string;
  metric: string;
  op: string;
  threshold: number;
  for: number;
  severity: string;
  enabled: boolean;
}

export interface Action {
  id: string;
  projectId: string;
  name: string;
  description: string;
  target: string;
  command: string;
  guard: string;
  guardGroup: string;
  lastRun?: string;
  lastResult: string;
}

export interface ServerMonitor {
  id: string;
  projectId: string;
  metricPrefix: string;
  interval: number;
  lastRun?: string;
  lastValues: Record<string, number> | null;
  lastData?: {matchedContainer?:string;disks?: {device?:string;volumes?:string[];directories?:string[];roles?:string[];resources?:string[];mount:string;usedGb:number;totalGb:number;pct:number}[]} | null;
}

export interface ServerInfo {
  monitor?: ServerMonitor | null;
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  authType: "password" | "key" | "local";
  hasPassword: boolean;
  hasKey: boolean;
  tags: string[] | null;
  facts: Record<string, string> | null;
  status: Status;
  lastSeen?: string;
  lastError: string;
  projectIds: string[];
  collectors: CollectorBrief[] | null;
}

export interface ProjectDetail {
  summary: ProjectSummary;
  collectors: Collector[];
  rules: AlertRule[];
  actions: Action[];
  alerts: Alert[];
  servers: ServerInfo[];
  board: Widget[];
  metrics: string[];
  ingestUrl: string;
}

export interface Channel {
  id: string;
  projectId?: string;
  secrets?: Record<string, string>;
  name: string;
  type: string;
  config: Record<string, string>;
  minSeverity: string;
  enabled: boolean;
  lastError: string;
  lastSentAt?: string;
}

export const usageBucketOptions = [5, 15, 30, 60] as const;

export interface Settings {
  globalMemory?: string;
  usageCurve?: "interval" | "cumulative";
  usageBucketMinutes?: (typeof usageBucketOptions)[number];
  engine: string;
  modelProtocol?: "openai" | "responses" | "anthropic" | "gemini";
  modelBaseUrl: string;
  hasApiKey: boolean;
  model: string;
  models: string[];
  thinkingLevel: string;
  ompPath: string;
  defaultInterval: number;
  instanceName: string;
  publicUrl: string;
  updateAPI?: number;
  approvalMode: string;
  version: string;
  detectedUrl: string;
}

export interface AskQuestion {
  id: string;
  question: string;
  options: { label: string; description?: string }[] | null;
  multi: boolean;
}

export interface ChatItem {
  streaming?: boolean;
  id: string;
  role: "user" | "assistant" | "thinking" | "tool" | "ask" | "link" | "notice" | "form";
  text?: string;
  tool?: { callId: string; name: string; args?: any; result?: string; isError: boolean; status: "running" | "done" | "error" };
  ask?: { requestId: string; title: string; questions: AskQuestion[]; kind: string; answered: boolean; answer?: any };
  link?: { url: string; title: string; provider: string; instructions: string; userCode?: string; relay: boolean; done: boolean };
  form?: {
    requestId: string;
    title: string;
    kind: string;
    fields: { name: string; label: string; type: string; value?: string; placeholder?: string; required: boolean }[];
    submitted: boolean;
    summary?: string;
  };
  level?: string;
  at: string;
}

export interface SessionBrief {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  items: number;
  turns?: number;
}

export interface AgentStatus {
  engine: string;
  ompPath: string;
  ompVersion: string;
  probeError?: string;
  installing: boolean;
  log: string;
  exitErr: string;
}
