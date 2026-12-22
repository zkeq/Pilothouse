import type {Board} from "../pages/Boards";
import { boardRange, rangeHours, type BoardRange } from "./boardRange";
import { usageBucketOptions, type ChatItem, type Channel } from "./types";
// In-browser mock of the Pilothouse API. Used by "演示数据" mode so the UI can
// be explored without a server. Data is generated deterministically per load.
import type { StreamEvent } from "./api";

const now = () => Math.floor(Date.now() / 1000);
const iso = (secAgo: number) => new Date(Date.now() - secAgo * 1000).toISOString();

let seed = 7;
function rnd() {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
}

/** Generates a 24h (or longer) series sampled every `step` seconds with a daily wave. */
function series(base: number, amp: number, noise: number, hours = 24, step = 300, opts: { floor?: number; trend?: number; profile?: number } = {}) {
  const pts: { t: number; v: number }[] = [];
  const end = now() - (now() % step);
  const n = Math.floor((hours * 3600) / step);
  for (let i = n; i >= 0; i--) {
    const t = end - i * step;
    const hour = new Date(t * 1000).getHours() + new Date(t * 1000).getMinutes() / 60;
    const wave = Math.sin(((hour - 8) / 24) * Math.PI * 2);
    let v = base + amp * wave + (rnd() - 0.5) * noise + (opts.trend ?? 0) * (n - i);
    if (opts.profile !== undefined) {
      // Distinct morning, midday and evening traffic patterns in the demo.
      const p = opts.profile;
      const peak = (h: number, w: number) => Math.exp(-(((hour - h) / w) ** 2));
      const volume = .09 + .45 * peak(9 + p, 1.8) + .76 * peak(14 - p, 2.2) + .68 * peak(19 + p, 2.1);
      v = base * volume * (1 + .15 * Math.sin(2.6 * hour + p) + .10 * Math.cos(4.1 * hour - p)) + (rnd() - .5) * noise;
    }
    if (opts.floor !== undefined) v = Math.max(opts.floor, v);
    pts.push({ t, v: Math.round(v * 10) / 10 });
  }
  return pts;
}

function down(pts: { t: number; v: number }[], max: number) {
  if (pts.length <= max) return pts;
  const k = Math.ceil(pts.length / max);
  const out: { t: number; v: number }[] = [];
  for (let i = 0; i < pts.length; i += k) {
    const slice = pts.slice(i, i + k);
    out.push({ t: slice[0].t, v: Math.round((slice.reduce((s, p) => s + p.v, 0) / slice.length) * 10) / 10 });
  }
  return out;
}

const M: Record<string, Record<string, { t: number; v: number }[]>> = {
  prj_lingxi: {
    "cdn.visits_5m": series(1850, 0, 130, 720, 300, { floor: 20, profile: 1 }),
    "cdn.traffic_mb_5m": series(640, 420, 160, 720, 300, { floor: 40 }),
    "cdn.requests_5m": series(3700, 0, 240, 720, 300, { floor: 40, profile: 1 }),
    "web.latency_ms": series(182, 40, 60, 24, 300, { floor: 60 }),
    "api.latency_ms": series(96, 22, 40, 24, 300, { floor: 30 }),
    "api.up": series(1, 0, 0),
    "srv.hk1.cpu_pct": series(38, 18, 14, 24, 300, { floor: 3 }),
    "srv.hk1.mem_pct": series(71, 4, 3),
    "srv.hk1.disk_pct": series(63.4, 0, 0.2, 24, 300, { trend: 0.004 }),
    "srv.hk1.net_tx_kbps": series(5200, 3400, 1500, 24, 300, { floor: 200 }),
  },
  prj_chaoxi: {
    "cf.requests_5m": series(2700, 0, 200, 720, 300, { floor: 100, profile: -1 }),
    "cf.traffic_mb_5m": series(185, 0, 40, 720, 300, { floor: 10, profile: -1 }),
    "cf.cache_hit_pct": series(91, 3, 3),
    "web.latency_ms": series(64, 12, 26, 24, 300, { floor: 20 }),
    "web.up": series(1, 0, 0),
  },
  prj_beidou: {
    "gw.qps": series(146, 80, 50, 24, 300, { floor: 4 }),
    "gw.error_pct": series(0.4, 0.2, 0.5, 24, 300, { floor: 0 }),
    "srv.sh2.cpu_pct": series(52, 22, 18, 24, 300, { floor: 4 }),
    "srv.sh2.mem_pct": series(83, 5, 4),
    "srv.sh2.disk_pct": series(87.1, 0, 0.3, 24, 300, { trend: 0.006 }),
    "srv.sh2.disk_free_gb": series(25.6, 0, 0.3, 24, 300, { trend: -0.012 }),
  },
  prj_mira: {
    "eo.visits_5m": series(970, 0, 85, 720, 300, { floor: 2, profile: 0 }),
    "eo.traffic_mb_5m": series(84, 60, 30, 720, 300, { floor: 2 }),
    "eo.requests_5m": series(1400, 0, 120, 720, 300, { floor: 2, profile: 0 }),
    "web.up": series(1, 0, 0),
  },
};

function sumLast(pid: string, metric: string, hours: number, offsetHours = 0) {
  const pts = M[pid]?.[metric] ?? [];
  const to = now() - offsetHours * 3600;
  const from = to - hours * 3600;
  return pts.filter((p) => p.t > from && p.t <= to).reduce((s, p) => s + p.v, 0);
}

function last(pid: string, metric: string) {
  const pts = M[pid]?.[metric] ?? [];
  return pts.length ? pts[pts.length - 1].v : undefined;
}

function range(pid: string, metric: string, hours = 24, max = 160) {
  const pts = M[pid]?.[metric] ?? [];
  return down(
    pts.filter((p) => p.t > now() - hours * 3600),
    max,
  );
}

// --- entities ---------------------------------------------------------------

const projects = [
  { id: "prj_lingxi", name: "灵犀写作", description: "AI 写作 SaaS · 付费用户 1,284", tags: ["商业", "SaaS"], color: "", order: 0 },
  { id: "prj_chaoxi", name: "潮汐短链", description: "短链与跳转统计服务", tags: ["工具"], color: "", order: 1 },
  { id: "prj_beidou", name: "北斗 API 网关", description: "内部服务统一网关", tags: ["基础设施"], color: "", order: 2 },
  { id: "prj_mira", name: "Mira 官网", description: "品牌官网与文档站", tags: ["官网"], color: "", order: 3 },
].map((p) => ({
  ...p,
  memory: "",
  memorySources: [],
  ingestToken: "ing_demo",
  createdAt: iso(86400 * 40),
  updatedAt: iso(3600),
}));

projects[0].memory = `<!-- source: hk-api-1:/srv/lingxi/OPERATIONS.md -->
# 灵犀写作 运维手册（由 Codex 在开发过程中维护）

## 部署
- 前端：EdgeOne Pages，站点 lingxi.app，分支 main 自动部署
- 后端：hk-api-1 上 docker compose（/srv/lingxi），容器 lingxi-api、lingxi-worker、redis

## 常见问题
- **生成任务卡住**：先看 \`docker logs lingxi-worker --since 10m\`，多半是上游模型限流，等待即可
- **API 502**：检查 lingxi-api 健康状态；内存超过 1.5G 需要重启

## 规则
- 修复后必须 **等 skill 任务全部结束** 再重启 lingxi-worker
- 不要在 20:00–23:00 高峰期做数据库迁移`;
projects[0].memorySources = [{ path: "/srv/lingxi/OPERATIONS.md", serverId: "srv_hk1", bytes: 1834, loadedAt: iso(86400 * 2) }] as any;

const resources: any[] = [
  { id: "res_l1", projectIds: ["prj_lingxi"], kind: "cdn", provider: "edgeone", name: "EdgeOne 加速", endpoint: "lingxi.app", upstream: "res_l2", meta: { zone: "zone-2q8f" }, notes: "" },
  { id: "res_l2", projectIds: ["prj_lingxi"], kind: "frontend", provider: "edgeone", name: "EdgeOne Pages", endpoint: "https://lingxi.app", upstream: "res_l3", meta: {}, notes: "" },
  { id: "res_l3", projectIds: ["prj_lingxi"], kind: "backend", provider: "self", name: "API · api.lingxi.app", endpoint: "https://api.lingxi.app", upstream: "res_l4", meta: {}, notes: "" },
  { id: "res_l4", projectIds: ["prj_lingxi"], kind: "container", provider: "docker", name: "lingxi-api", endpoint: "", serverId: "srv_hk1", container: "lingxi-api", meta: {}, notes: "" },
  { id: "res_l5", projectIds: ["prj_lingxi"], kind: "container", provider: "docker", name: "lingxi-worker", endpoint: "", serverId: "srv_hk1", container: "lingxi-worker", meta: {}, notes: "" },
  { id: "res_l6", projectIds: ["prj_lingxi", "prj_beidou"], kind: "server", provider: "tencentcloud", name: "hk-api-1", endpoint: "43.154.x.x", serverId: "srv_hk1", meta: {}, notes: "" },
  { id: "res_c1", projectIds: ["prj_chaoxi"], kind: "cdn", provider: "cloudflare", name: "Cloudflare Zone", endpoint: "chx.ink", upstream: "res_c2", meta: {}, notes: "" },
  { id: "res_c2", projectIds: ["prj_chaoxi"], kind: "backend", provider: "cloudflare", name: "Workers · redirect", endpoint: "https://chx.ink", upstream: "res_c3", meta: {}, notes: "" },
  { id: "res_c3", projectIds: ["prj_chaoxi"], kind: "database", provider: "cloudflare", name: "D1 · links", endpoint: "", meta: {}, notes: "" },
  { id: "res_b1", projectIds: ["prj_beidou"], kind: "backend", provider: "self", name: "gateway", endpoint: "https://gw.internal.example", upstream: "res_b2", meta: {}, notes: "" },
  { id: "res_b2", projectIds: ["prj_beidou"], kind: "container", provider: "docker", name: "beidou-gateway", endpoint: "", serverId: "srv_sh2", container: "beidou-gateway", meta: {}, notes: "" },
  { id: "res_b3", projectIds: ["prj_beidou"], kind: "server", provider: "aliyun", name: "sh-core-2", endpoint: "47.101.x.x", serverId: "srv_sh2", meta: {}, notes: "" },
  { id: "res_m1", projectIds: ["prj_mira"], kind: "frontend", provider: "edgeone", name: "EdgeOne Pages", endpoint: "https://mira.design", meta: {}, notes: "" },
  { id: "res_m2", projectIds: ["prj_mira"], kind: "storage", provider: "tencentcloud", name: "Mira 素材库 · COS", endpoint: "assets.cos.example.com", meta: {}, notes: "" },
  { id: "res_m3", projectIds: ["prj_mira"], kind: "cdn", provider: "dogecloud", name: "图片加速", endpoint: "images.mira.design", meta: {source:"https://assets.cos.example.com/"}, notes: "" },
];

function col(id: string, pid: string, name: string, type: string, status: string, message: string, ago: number, extra: any = {}) {
  return { id, projectId: pid, name, type, status, lastStatus: status, message, lastMessage: message, lastRun: iso(ago), interval: 300, enabled: true, metricPrefix: "", config: {}, lastDurationMs: 380, lastValues: {}, failCount: 0, ...extra };
}

const collectors: any[] = [
  col("col_l1", "prj_lingxi", "EdgeOne 访问统计", "command", "ok", "近 5 分钟 412 次访问", 64, { resourceId: "res_l1", metricPrefix: "cdn.", config: { command: "~/.pilothouse-scripts/edgeone-l7.sh zone-2q8f" } }),
  col("col_l2", "prj_lingxi", "前端在线", "http", "ok", "HTTP 200 · 176ms", 64, { resourceId: "res_l2", metricPrefix: "web.", config: { url: "https://lingxi.app" } }),
  col("col_l3", "prj_lingxi", "API 健康", "http", "ok", "HTTP 200 · 92ms", 64, { resourceId: "res_l3", metricPrefix: "api.", config: { url: "https://api.lingxi.app/healthz" } }),
  col("col_l4", "prj_lingxi", "lingxi-api 容器", "docker", "ok", "容器 running (healthy) · CPU 12.4% · 内存 812MB", 64, { resourceId: "res_l4",config:{serverId:"srv_hk1"},lastValues:{cpu_pct:12.4,mem_pct:10,mem_mb:812} }),
  col("col_l5", "prj_lingxi", "lingxi-worker 容器", "docker", "ok", "容器 running · CPU 31.0% · 内存 1204MB", 64, { resourceId: "res_l5",config:{serverId:"srv_hk1"},lastValues:{cpu_pct:31,mem_pct:15,mem_mb:1204} }),
  col("col_l6", "prj_lingxi", "hk-api-1 健康", "server", "ok", "CPU 41% · 内存 72% · 磁盘 63%", 64, { resourceId: "res_l6", metricPrefix: "srv.hk1." }),
  col("col_c1", "prj_chaoxi", "Cloudflare 请求量", "command", "ok", "近 5 分钟 2,410 请求 · 缓存 92%", 120, { resourceId: "res_c1", metricPrefix: "cf." }),
  col("col_c2", "prj_chaoxi", "跳转在线", "http", "ok", "HTTP 301 · 58ms", 120, { resourceId: "res_c2", metricPrefix: "web." }),
  col("col_b1", "prj_beidou", "网关指标", "ssh_command", "ok", "QPS 151 · 错误率 0.3%", 40, { resourceId: "res_b1", metricPrefix: "gw." }),
  col("col_b2", "prj_beidou", "beidou-gateway 容器", "docker", "ok", "容器 running · CPU 22.1% · 内存 640MB", 40, { resourceId: "res_b2",config:{serverId:"srv_sh2"},lastValues:{cpu_pct:22.1,mem_pct:4,mem_mb:640} }),
  col("col_b3", "prj_beidou", "sh-core-2 健康", "server", "warn", "CPU 55% · 内存 84% · 磁盘 87% · 系统盘 / 使用率 87%", 40, { resourceId: "res_b3", metricPrefix: "srv.sh2." }),
  col("col_m1", "prj_mira", "EdgeOne 访问统计", "command", "ok", "近 5 分钟 71 次访问", 210, { resourceId: "res_m1", metricPrefix: "eo." }),
  col("col_m2", "prj_mira", "官网在线", "http", "ok", "HTTP 200 · 143ms", 210, { resourceId: "res_m1", metricPrefix: "web." }),
];

const skillNames = ["周报生成", "竞品摘要", "SEO 文章批量", "用户画像刷新", "长文润色", "日报推送", "选题挖掘", "邮件营销文案", "知识库同步", "图片配文", "课程大纲", "评论回复草稿", "关键词扩展", "落地页改写"];
const tasks: any[] = skillNames.map((name, i) => {
  const status = i === 3 ? "failed" : i === 12 ? "running" : i === 13 ? "queued" : "success";
  const ago = (skillNames.length - i) * 2900 + 400;
  return {
    id: "tsk_" + i,
    projectId: "prj_lingxi",
    externalId: "skill-" + (1217 * 100 + i),
    name,
    group: "skill",
    status,
    progress: status === "success" ? 100 : status === "running" ? 64 : status === "failed" ? 38 : 0,
    message: status === "failed" ? "上游模型 429 Too Many Requests，重试 3 次后放弃" : status === "running" ? "第 7/11 段" : "",
    startedAt: iso(ago + 600),
    finishedAt: status === "success" || status === "failed" ? iso(ago) : undefined,
    updatedAt: iso(ago),
  };
});

const alerts: any[] = [
  { id: "alt_1", projectId: "prj_lingxi", source: "task:prj_lingxi:skill-121703", severity: "critical", title: "任务失败：用户画像刷新", message: "上游模型 429 Too Many Requests，重试 3 次后放弃", status: "firing", count: 1, createdAt: iso(31000), updatedAt: iso(31000) },
  { id: "alt_2", projectId: "prj_beidou", source: "rule:rul_disk", severity: "warning", title: "sh-core-2 磁盘偏高", message: "srv.sh2.disk_pct = 87.1（阈值 > 85）", status: "firing", count: 14, createdAt: iso(9400), updatedAt: iso(40) },
  { id: "alt_3", projectId: "prj_chaoxi", source: "collector:col_c2", severity: "critical", title: "跳转在线 异常", message: "dial tcp: i/o timeout", status: "resolved", count: 2, createdAt: iso(86400 + 5000), updatedAt: iso(86400 + 4400), resolvedAt: iso(86400 + 4400) },
];

const activity: any[] = [
  { id: "a1", projectId: "prj_lingxi", kind: "task", text: "任务完成：关键词扩展", at: iso(3300) },
  { id: "a2", projectId: "prj_beidou", kind: "alert", text: "告警：sh-core-2 磁盘偏高 — srv.sh2.disk_pct = 87.1", at: iso(9400) },
  { id: "a3", projectId: "prj_lingxi", kind: "action", text: "Agent 执行了「重启 lingxi-worker」(exit 0)", at: iso(20400) },
  { id: "a4", projectId: "prj_lingxi", kind: "alert", text: "告警：任务失败：用户画像刷新", at: iso(31000) },
  { id: "a5", projectId: "prj_mira", kind: "project", text: "Agent 更新了项目 Mira 官网", at: iso(86400 * 2) },
];

const servers: any[] = [
  { id: "local", name: "本机 (pilothouse-hk)", host: "127.0.0.1", port: 0, user: "-", authType: "local", hasPassword: false, hasKey: false, tags: ["pilothouse"], facts: { os: "Ubuntu 24.04.1 LTS", cpus: "2", memMb: "3911" }, status: "ok", lastSeen: iso(60), lastError: "", projectIds: [], collectors: [] },
  { id: "srv_hk1", monitor: { id:"col_l6",projectId:"prj_lingxi",metricPrefix:"srv.hk1.",interval:300,lastRun:iso(64),
    lastValues:{cpu_pct:41,mem_pct:72,mem_used_mb:5717,mem_total_mb:7940,disk_pct:42,disk_total_gb:200,disk_used_gb:84,net_rx_kbps:1830,net_tx_kbps:872},
    lastData:{disks:[{device:"/dev/vda1",mount:"/",totalGb:80,usedGb:48,pct:60},{device:"/dev/vdb1",mount:"/data",totalGb:120,usedGb:36,pct:30,roles:["volume"]}]}}, name: "hk-api-1", host: "43.154.x.x", port: 22, user: "root", authType: "password", hasPassword: true, hasKey: false, tags: ["腾讯云", "香港"], facts: { os: "Debian GNU/Linux 12", cpus: "4", memMb: "7940", containers: "6", arch: "x86_64" }, status: "ok", lastSeen: iso(64), lastError: "", projectIds: ["prj_lingxi", "prj_beidou"], collectors: [collectors[5]] },
  { id: "srv_sh2", name: "sh-core-2", host: "47.101.x.x", port: 22, user: "ops", authType: "key", hasPassword: false, hasKey: true, tags: ["阿里云", "上海"], facts: { os: "Ubuntu 22.04.4 LTS", cpus: "8", memMb: "15988", containers: "11", arch: "x86_64" }, status: "warn", lastSeen: iso(40), lastError: "", projectIds: ["prj_beidou"], collectors: [collectors[10]] },
];

const demoViews = new Map<string,any>();
const demoCharts:any[]=[];
function demoInputs(rows:any[],period:BoardRange="24h"){
  return rows.map(r=>({...r,label:r.label||r.metric,points:range(r.project,r.metric,rangeHours(period),400)}));
}
function w(id: string, pid: string, title: string, type: string, size: string, pinned: boolean, order: number, config: any, data: any) {
  const edit=demoViews.get(id);
  if(edit?.view?.inputs?.length)data.inputs=demoInputs(edit.view.inputs);
  return { id, projectId: pid, title:edit?.title||title, type, size, pinned, order, config:edit ? {...config,view:edit.view}:config, data, updatedAt: iso(3600) };
}

function statData(pid: string, metric: string, agg: "sum" | "last", hours = 24) {
  if (agg === "sum") return { value: sumLast(pid, metric, hours), previous: sumLast(pid, metric, hours, hours), spark: range(pid, metric, hours, 48), at: now() };
  const pts = range(pid, metric, hours, 48);
  return { value: last(pid, metric), previous: pts[0]?.v, spark: pts, at: now() };
}

function taskCounts(pid: string) {
  const counts: Record<string, number> = { total: 0 };
  const hourly = Array.from({ length: 24 }, () => ({}) as Record<string, number>);
  for (const t of tasks.filter((t) => t.projectId === pid)) {
    counts[t.status] = (counts[t.status] ?? 0) + 1;
    counts.total++;
    const h = Math.floor((Date.now() - new Date(t.updatedAt).getTime()) / 3600000);
    if (h >= 0 && h < 24) hourly[23 - h][t.status] = (hourly[23 - h][t.status] ?? 0) + 1;
  }
  return { counts, hourly, expected: 16 };
}

function statusItems(pid: string) {
  return {
    items: collectors
      .filter((c) => c.projectId === pid)
      .map((c) => ({ id: c.id, label: c.name, type: c.type, status: c.status, message: c.message, lastRun: c.lastRun })),
  };
}

function chart(pid: string, metrics: [string, string][], hours = 24) {
  return { series: metrics.map(([m, label]) => ({ metric: m, label, points: range(pid, m, hours) })), from: now() - hours * 3600, to: now() };
}

const demoRankings = [
  w("demo-paths","prj_lingxi","页面访问排行","ranking","lg",false,13,{
    collector_id:"col_l1",unit:"次",labelTitle:"页面 · 路径",valueTitle:"访问次数",limit:5,
  },{}),
];
collectors[0].lastData=[
  {label:"工作台",detail:"/workspace",value:1458}, {label:"产品首页",detail:"/",value:1026},
  {label:"文档",detail:"/docs",value:855}, {label:"记录",detail:"/activity",value:506},
  {label:"账户",detail:"/account",value:124}, {label:"定价",detail:"/pricing",value:97},
];

function demoRanking(pid:string,c:any) {
  const hours=rangeHours(boardRange(c.range));
  const source=collectors.find(item=>item.id===c.collector_id && item.projectId===pid)?.lastData;
  const rows:{label:string; detail:string; value:number}[]=[];
  if(c.collector_id && Array.isArray(source)){
    for (const row of source) {
      const value=Number(row[c.valueKey||"value"]);
      if(Number.isFinite(value) && value>=0)rows.push({label:row[c.labelKey||"label"],detail:row[c.detailKey||"detail"],value});
    }
  }
  for (const item of c.series??[]) {
    const pts=range(pid,item.metric,hours,Infinity).map(p=>p.v);
    if(!pts.length || (c.agg==="increase" && pts.length<2)) continue;
    const sum=pts.reduce((x,y)=>x+y,0);
    const value=c.agg==="sum"?sum:c.agg==="avg"?sum/pts.length:c.agg==="max"?Math.max(...pts):
      c.agg==="increase"?pts.reduce((x,y,i)=>i?x+(y>=pts[i-1]?y-pts[i-1]:y):0,0):pts[pts.length-1];
    rows.push({label:item.label||item.metric,detail:item.detail,value});
  }
  const total=rows.reduce((x,y)=>x+y.value,0);
  return {total, count:rows.length,rows:rows.sort((a,b)=>b.value-a.value).map(r=>({...r,share:total?r.value/total*100:0}))};
}

function boards(period?: BoardRange): Record<string, any[]> {
  const result:Record<string,any[]> = {
    prj_lingxi: [
      w("w-graph", "prj_lingxi", "项目架构", "resources", "xl", false, 12, {topology:{
        daily_totals:true,groups:[{name:"网站",resource_ids:["res_l1","res_l2","res_l3"],traffic_metric:"cdn.traffic_mb_5m",requests_metric:"cdn.visits_5m"},{name:"应用",resource_ids:["res_l4","res_l5"]}],
        links:[[1,2],[2,3],[3,4],[3,5],[4,6],[5,6]].map(([a,b])=>({from:"res_l"+a,to:"res_l"+b}))
      }},{}),
      w("w1", "prj_lingxi", "24h 访问次数", "stat", "sm", true, 0, { metric: "cdn.visits_5m", agg: "sum", unit: "次" }, statData("prj_lingxi", "cdn.visits_5m", "sum")),
      w("w2", "prj_lingxi", "24h 流量", "stat", "sm", true, 1, { metric: "cdn.traffic_mb_5m", agg: "sum", unit: "MB" }, statData("prj_lingxi", "cdn.traffic_mb_5m", "sum")),
      w("w3", "prj_lingxi", "Skill 任务 · 今日", "progress", "sm", true, 2, { source: "tasks", group: "skill" }, taskCounts("prj_lingxi")),
      w("w4", "prj_lingxi", "API 延迟", "stat", "sm", false, 3, { metric: "api.latency_ms", unit: "ms", warnAbove: 300 }, statData("prj_lingxi", "api.latency_ms", "last")),
      w("w5", "prj_lingxi", "访问趋势（每 5 分钟）", "chart", "lg", false, 4, { kind: "area", unit: "次" }, chart("prj_lingxi", [["cdn.visits_5m", "访问次数"]])),
      w("w6", "prj_lingxi", "链路在线", "status", "lg", false, 5, {}, statusItems("prj_lingxi")),
      w("w7", "prj_lingxi", "前后端延迟", "chart", "lg", false, 6, { kind: "line", unit: "ms" }, chart("prj_lingxi", [["web.latency_ms", "前端"], ["api.latency_ms", "API"]])),
      w("w8", "prj_lingxi", "hk-api-1 资源", "gauge", "sm", false, 7, { metric: "srv.hk1.mem_pct", unit: "%", warn: 80, crit: 90, label: "内存" }, { value: last("prj_lingxi", "srv.hk1.mem_pct") }),
      w("w9", "prj_lingxi", "hk-api-1 磁盘", "gauge", "sm", false, 8, { metric: "srv.hk1.disk_pct", unit: "%", warn: 80, crit: 90, label: "磁盘" }, { value: last("prj_lingxi", "srv.hk1.disk_pct") }),
      w("w10", "prj_lingxi", "Skill 任务流水", "tasks", "lg", false, 9, { group: "skill", limit: 8 }, { tasks: [...tasks].reverse().slice(0, 8) }),
      w("w11", "prj_lingxi", "付费转化（自定义组件）", "custom", "md", false, 10, {
        code: `function Widget({ ctx }) {
  const paid = 1284, trial = 9311;
  const pct = (paid / trial * 100);
  return (
    <div style={{display:"flex",flexDirection:"column",gap:10}}>
      <div style={{fontSize:34,fontFamily:"var(--font-display)"}}>{ctx.fmt(pct,1)}<span style={{fontSize:14,color:ctx.theme.muted}}> %</span></div>
      <div style={{color:ctx.theme.muted,fontSize:12}}>{paid} 付费 / {trial} 试用</div>
      <ctx.Sparkline points={ctx.series("cdn.visits_5m")} height={36} />
    </div>
  );
}`,
        series: ["cdn.visits_5m"],
      }, { metrics: {}, series: { "cdn.visits_5m": range("prj_lingxi", "cdn.visits_5m", 24, 60) } }),
    ],
    prj_chaoxi: [
      w("c1", "prj_chaoxi", "24h 请求数", "stat", "sm", true, 0, { metric: "cf.requests_5m", agg: "sum", unit: "次" }, statData("prj_chaoxi", "cf.requests_5m", "sum")),
      w("c2", "prj_chaoxi", "缓存命中率", "stat", "sm", true, 1, { metric: "cf.cache_hit_pct", unit: "%" }, statData("prj_chaoxi", "cf.cache_hit_pct", "last")),
      w("c3", "prj_chaoxi", "跳转延迟", "stat", "sm", true, 2, { metric: "web.latency_ms", unit: "ms" }, statData("prj_chaoxi", "web.latency_ms", "last")),
      w("c4", "prj_chaoxi", "请求趋势", "chart", "xl", false, 3, { kind: "bar", unit: "次" }, chart("prj_chaoxi", [["cf.requests_5m", "请求"]], 6)),
      w("c5", "prj_chaoxi", "链路在线", "status", "lg", false, 4, {}, statusItems("prj_chaoxi")),
    ],
    prj_beidou: [
      w("b1", "prj_beidou", "网关 QPS", "stat", "sm", true, 0, { metric: "gw.qps", unit: "" }, statData("prj_beidou", "gw.qps", "last")),
      w("b2", "prj_beidou", "错误率", "stat", "sm", true, 1, { metric: "gw.error_pct", unit: "%", decimals: 2, warnAbove: 1 }, statData("prj_beidou", "gw.error_pct", "last")),
      w("b3", "prj_beidou", "sh-core-2 磁盘", "gauge", "sm", true, 2, { metric: "srv.sh2.disk_pct", unit: "%", warn: 80, crit: 90, label: "约 9 天写满" }, { value: last("prj_beidou", "srv.sh2.disk_pct") }),
      w("b4", "prj_beidou", "CPU / 内存", "chart", "lg", false, 3, { kind: "line", unit: "%" }, chart("prj_beidou", [["srv.sh2.cpu_pct", "CPU"], ["srv.sh2.mem_pct", "内存"]])),
      w("b5", "prj_beidou", "剩余磁盘", "chart", "lg", false, 4, { kind: "area", unit: "GB" }, chart("prj_beidou", [["srv.sh2.disk_free_gb", "可用空间"]])),
    ],
    prj_mira: [
      w("m1", "prj_mira", "24h 访问次数", "stat", "sm", true, 0, { metric: "eo.visits_5m", agg: "sum", unit: "次" }, statData("prj_mira", "eo.visits_5m", "sum")),
      w("m2", "prj_mira", "24h 流量", "stat", "sm", true, 1, { metric: "eo.traffic_mb_5m", agg: "sum", unit: "MB" }, statData("prj_mira", "eo.traffic_mb_5m", "sum")),
      w("m3", "prj_mira", "访问趋势", "chart", "xl", false, 2, { kind: "area", unit: "次" }, chart("prj_mira", [["eo.visits_5m", "访问"]])),
    ],
  };
  for(const item of demoRankings) (result[item.projectId]??=[]).push({...item,data:demoRanking(item.projectId,item.config)});
  if (period) {
    const hours = rangeHours(period);
    for (const [pid, widgets] of Object.entries(result)) {
      for (const w of widgets) {
        const c = w.config;
        if (w.type === "chart") w.data = chart(pid, w.data.series.map((s:any) => [s.metric, s.label]), hours);
        if (w.type === "stat") {
          w.title = w.title.replace(/^24h /, "");
          w.data = statData(pid, c.metric, c.agg, hours);
        }
        if (w.type === "ranking") w.data = demoRanking(pid, {...c, range:period});
        if (w.type === "custom") for (const metric of c.series) w.data.series[metric] = range(pid, metric, hours, 60);
        w.data.range = period;
      }
    }
  }
  for(const c of demoCharts.filter(c=>c.projectId)) (result[c.projectId]??=[]).push(demoChart(c,period));
  return result;
}
function demoChart(c:any,period:BoardRange="24h"){
  return w(c.id,c.projectId,c.title,"chart",c.size,false,0,c.config,{series:demoInputs(c.config.series,period),from:now()-rangeHours(period)*3600,to:now()});
}

function overviewBoard(period: BoardRange = "24h") {
  const hours = rangeHours(period);
  const to = now();
  const step = hours <= 1 ? 300 : hours <= 6 ? 900 : hours <= 24 ? 3600 : 86400;
  const from = step === 86400 ? Math.floor((to+28800)/86400)*86400-28800-(hours-24)*3600 : to-hours*3600;
  const start = step === 86400 ? from : from - from%step;
  const sources = [
    ["prj_lingxi","cdn.traffic_mb_5m","灵犀写作"],
    ["prj_chaoxi","cf.traffic_mb_5m","潮汐短链"],
    ["prj_mira","eo.traffic_mb_5m","Mira 官网"],
  ].map(([project,metric,label]) => {
    const values = Array<number | null>(Math.floor((to-start)/step)+1).fill(null);
    for (const point of M[project][metric]) {
      if (point.t < from || point.t > to) continue;
      const i = Math.floor((point.t-start)/step);
      values[i] = (values[i] ?? 0) + Math.round(point.v);
    }
    return {project,metric,label,values};
  });
  const curves = (requests:boolean) => sources.map(({project,metric,label}) => {
    if(requests) metric = metric.replace("traffic_mb_5m","requests_5m");
    const raw = M[project][metric].filter(p=>p.t<=to && (demoCurve!=="interval" || p.t>=from)).map(p=>({t:p.t,v:Math.round(p.v)}));
    const points = demoUsageCurve(raw,true,requests && step===86400 ? 86400 : demoBucketMinutes*60).points.filter(p=>p.t >= start);
    return {project,metric,label,counter:"daily",points:demoCurve==="cumulative" ? down(points,1200) : points};
  });
  return [
    w("o1", "", "项目流量与请求数", "chart", "xl", false, 0, { kind: "area", usageLayout: "projectOverlay", unit: "MB" }, {
      usageCurve:demoCurve, usageBucketMinutes:demoCurve==="interval"?demoBucketMinutes:undefined,
      series: curves(false), requestSeries: curves(true),
      from, to,
      breakdown: {from,to,step,updatedAt:to-to%300,sources},
    }),
    ...demoCharts.filter(c=>!c.projectId).map(c=>demoChart(c,period)),
  ];
}

const status: Record<string, string> = { prj_lingxi: "down", prj_chaoxi: "ok", prj_beidou: "warn", prj_mira: "ok" };

function summary(p: any) {
  const b = boards()[p.id] ?? [];
  const t = tasks.filter((x) => x.projectId === p.id);
  const t24: Record<string, number> = {};
  t.forEach((x) => {
    t24[x.status] = (t24[x.status] ?? 0) + 1;
    t24.total = (t24.total ?? 0) + 1;
  });
  return {
    project: p,
    status: status[p.id],
    resources: resources.filter((r) => r.projectIds.includes(p.id)),
    collectors: collectors.filter((c) => c.projectId === p.id).map((c) => ({ id: c.id, name: c.name, type: c.type, resourceId: c.resourceId, status: c.status, message: c.message, lastRun: c.lastRun })),
    openAlerts: alerts.filter((a) => a.projectId === p.id && a.status === "firing").length,
    tasks24h: t24,
    pinned: b.filter((x) => x.pinned),
    pinnedData: b.filter((x) => x.pinned),
    lastActivity: activity.find((a) => a.projectId === p.id),
  };
}

// --- demo agent -----------------------------------------------------------------

type Listener = (e: StreamEvent) => void;
const listeners = new Map<string, Set<Listener>>();
function emit(topic: string, e: StreamEvent) {
  listeners.get(topic)?.forEach((l) => l(e));
}

const samples = [
  ["", "检查项目运行状况", "有哪些项目需要我注意？", "有两个项目需要关注。**灵犀写作** 的用户画像刷新任务失败，**北斗 API 网关** 的磁盘占用达到 87.1%。\n\n建议先检查画像任务的请求频率，再确认网关日志的保留周期。"],
  ["", "接入潮汐短链", "查看潮汐短链的监控配置。", "已关联 Cloudflare 和 Workers，面板上可以查看请求量、命中率和跳转延迟。"],
  ["", "整理服务器清单", "目前有哪些服务器？", "除本机外，还有香港的 hk-api-1 和上海的 sh-core-2。"],
  ["prj_lingxi", "分析画像刷新任务", "画像任务为什么失败？", "上游接口返回 429。任务重试了三次，仍未成功。"],
  ["prj_lingxi", "查看应用资源", "后端在哪台机器上？", "API 与 worker 部署在 hk-api-1。"],
];
const sessions: any[] = samples.map(([projectId,title,question,reply],i) => ({
  id: "sample-" + i, projectId, title, busy: false, createdAt: iso(850 + i * 13000),
  items: [
    {id:"u"+i, role:"user", text:question, at:iso(850+i*13000)},
    ...(i===0?[
      {id:"think-sample",role:"thinking",text:"我会先核对各个项目最近一次采样，再看未恢复的告警。这样可以分清哪些是偶发的任务失败，哪些需要尽快处理。",at:iso(850)},
      {id:"service-sample",role:"tool",tool:{callId:"service-sample",name:"ph_overview",args:{},result:'{"projects":2,"alerts":2}',status:"done"},at:iso(850)},
      {id:"tasks-sample",role:"tool",tool:{callId:"tasks-sample",name:"ph_tasks",args:{project_id:"prj_lingxi",limit:5},result:'[{"name":"用户画像刷新","status":"failed","message":"HTTP 429"}]',status:"done"},at:iso(849)}
    ]:[]),
    {id:"a"+i, role:"assistant", text:reply, at:iso(849+i*13000)},
  ],
}));
let demoUpgrade=0;
let pendingAsk: { sid: string; reqId: string } | null = null;

function pushItem(sid: string, item: any) {
  const s = sessions.find((x) => x.id === sid);
  if (!s) return;
  s.updatedAt = new Date().toISOString();
  const i = s.items.findIndex((x: any) => x.id === item.id);
  if (i >= 0) s.items[i] = item;
  else s.items.push(item);
  emit("/api/agent/sessions/" + sid + "/stream", { type: "item", data: item });
}

function setBusy(sid: string, busy: boolean) {
  const s = sessions.find((x) => x.id === sid);
  if (s) s.busy = busy;
  emit("/api/agent/sessions/" + sid + "/stream", { type: "status", data: { busy } });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let itemSeq = 0;
const nid = () => "itm_demo_" + ++itemSeq;

async function streamText(sid: string, text: string, role="assistant") {
  const id = nid();
  pushItem(sid, { id, role, text: "", at: new Date().toISOString() });
  let acc = "";
  for (const ch of text.match(/.{1,6}/gs) ?? []) {
    acc += ch;
    emit("/api/agent/sessions/" + sid + "/stream", { type: "delta", data: { id, text: ch } });
    await wait(70);
  }
  pushItem(sid, { id, role, text: acc, at: new Date().toISOString() });
}

async function tool(sid: string, name: string, args: any, result: string, ms = 700) {
  const id = nid();
  pushItem(sid, { id, role: "tool", tool: { callId: id, name, args, status: "running", isError: false }, at: new Date().toISOString() });
  if(name==="ph_docker_scan") emit("/api/agent/sessions/"+sid+"/stream",{type:"tool_progress",data:{id,text:"正在读取容器运行状态…"}});
  await wait(ms);
  pushItem(sid, { id, role: "tool", tool: { callId: id, name, args, result, status: "done", isError: false }, at: new Date().toISOString() });
}

async function runDemoAgent(sid: string, text: string) {
  setBusy(sid, true);
  await wait(400);
  if (/工单|交给\s*Codex/i.test(text)) {
    const pid=sessions.find(s=>s.id===sid)?.projectId || "prj_lingxi";
    const project=projects.find(x=>x.id===pid);
    const alert=alerts.find(x=>x.projectId===pid);
    if (project && alert) {
      const {demoDelivery}=await import("./demoDelivery");
      const data=demoDelivery(project,alerts,{op:"list"});
      const args={project_id:pid,op:"issue",ticket:{alertId:alert.id,repoId:data.repos[0]?.id,suggestion:"核查故障版本、复现异常并补充回归测试。"}};
      const t=demoDelivery(project,alerts,args);
      await tool(sid,"ph_delivery",args,JSON.stringify({ticketId:t.id,projectId:pid,prompt:t.prompt,title:t.title}));
      await streamText(sid,"已根据最近一条告警生成演示工单，点击「复制给 Codex」即可交接。");
    } else await streamText(sid,"该演示项目暂时没有可关联的告警。");
    setBusy(sid,false);
    return;
  }
  if (/docker|容器|扫描|负载|异常|查询|运行状况|流量|最近失败/i.test(text)) {
    await streamText(sid, /docker|容器/i.test(text) ? "先检查本机 Docker 的运行状态和健康检查结果，再把异常容器与已退出的容器分开列出。" : "先读取当前项目的监控记录，核对最新一次采样时间和服务状态。", "thinking");
    if(!sessions.find(s=>s.id===sid)?.busy)return;
    if (/docker|容器/i.test(text)) {
      const containers = ["web-api-1","web-mysql-1","worker-1","redis-1","web-proxy-1","old-api-1","metrics-1"].map((name,i)=>({name, image:["app:1.2","mysql:8.4","worker:2","redis:7","nginx:alpine","app:1.1","stats:1"][i], ports:i===0?"0.0.0.0:18080->8000/tcp":"",state:i===5?"exited":"running",status:i===5?"Exited (0)":i===2?"Up 1 day (unhealthy)":"Up 8 days (healthy)"}));
      await tool(sid,"ph_docker_scan",{server_id:"local"},JSON.stringify({containers},null,2));
      if(!sessions.find(s=>s.id===sid)?.busy)return;
      await streamText(sid,"**6 个运行中，1 个已退出。** worker-1 的健康检查失败。\n\n本次仅扫描，未接入项目或创建采集器。");
    } else {
      if(/负载/.test(text))await tool(sid,"ph_server_exec",{server_id:"local",command:"uptime && free -h"},"load average: 0.32, 0.45, 0.41\n              total     used     free\nMem:          8 GiB    3 GiB    5 GiB",2400);
      await tool(sid,"ph_overview",{},'{"projects":[{"name":"演示项目","status":"ok"}]}');
      if(!sessions.find(s=>s.id===sid)?.busy)return;
      await streamText(sid,"查询完成。当前使用演示数据。");
    }
    setBusy(sid,false);
    return;
  }
  if (/cloudflare|cf|wrangler|短链/i.test(text) || sessions.find((s) => s.id === sid)?.stage === undefined) {
    await tool(sid, "ph_overview", {}, '{"projects":[{"id":"prj_chaoxi","name":"潮汐短链","status":"ok"}, …]}', 500);
    await tool(sid, "bash", { command: "npm i -g wrangler --registry=https://registry.npmmirror.com" }, "added 1 package in 9s\nwrangler 3.99.0", 1400);
    await tool(sid, "bash", { command: "nohup wrangler login --browser=false > /tmp/wrangler-login.log 2>&1 &\nsleep 2; cat /tmp/wrangler-login.log" }, "Visit this link to authenticate: https://dash.cloudflare.com/oauth2/auth?response_type=code&client_id=54d11594-…", 900);
    pushItem(sid, {
      id: nid(),
      role: "link",
      link: { url: "https://dash.cloudflare.com/oauth2/auth?response_type=code&client_id=demo", title: "登录 Cloudflare", provider: "cloudflare", instructions: "在手机或电脑浏览器中打开并授权。授权后浏览器会跳到 localhost:8976，打不开没关系，把地址栏的完整地址粘贴到下面即可。", relay: true, done: false },
      at: new Date().toISOString(),
    });
    await wait(600);
    await streamText(sid, "授权链接已发给你（也推送到了 Bark）。授权完成后我会列出账号下的 Zone。\n\n为了演示，假设你已经授权，账号下发现 3 个站点：");
    const reqId = "ask_demo_" + itemSeq;
    pendingAsk = { sid, reqId };
    pushItem(sid, {
      id: reqId,
      role: "ask",
      ask: {
        requestId: reqId,
        title: "选择要接入监控的站点",
        kind: "ask",
        answered: false,
        questions: [{ id: "q1", question: "要把哪些 Cloudflare Zone 关联到「潮汐短链」？", multi: true, options: [{ label: "chx.ink", description: "Workers · 24h 51.2 万请求" }, { label: "go.chx.ink", description: "Redirect Rules" }, { label: "status.chx.ink", description: "Pages" }] }],
      },
      at: new Date().toISOString(),
    });
    const s = sessions.find((x) => x.id === sid);
    if (s) s.stage = "ask";
    setBusy(sid, false);
    return;
  }
  await streamText(sid, "这是演示模式，Agent 不会真正执行命令。连接你自己的 Pilothouse 服务端后，这里就是 oh-my-pi 驱动的运维 Agent：它可以安装 CLI、引导授权、SSH 到服务器、配置采集器和面板。");
  setBusy(sid, false);
}

async function continueDemo(sid: string, answer: any) {
  setBusy(sid, true);
  const picked = (answer?.q1 ?? []).join("、") || "chx.ink";
  await wait(300);
  await tool(sid, "ph_upsert_resource", { project_ids: ["prj_chaoxi"], kind: "cdn", provider: "cloudflare", name: picked }, '{"id":"res_c1"}', 500);
  await tool(sid, "bash", { command: "~/.pilothouse-scripts/cf-zone-analytics.sh chx.ink" }, '{"metrics":{"requests_5m":2410,"cache_hit_pct":92.1},"message":"近 5 分钟 2,410 请求 · 缓存 92%"}', 900);
  await tool(sid, "ph_upsert_collector", { project_id: "prj_chaoxi", name: "Cloudflare 请求量", type: "command", interval_sec: 300, metric_prefix: "cf." }, '{"id":"col_c1","firstRun":{"status":"ok"}}', 700);
  await tool(sid, "ph_upsert_widget", { project_id: "prj_chaoxi", title: "24h 请求数", type: "stat", pinned: true, config: { metric: "cf.requests_5m", agg: "sum" } }, "组件已保存 id=c1", 500);
  await streamText(sid, `已接入 **${picked}**：\n\n- 采集器「Cloudflare 请求量」每 **5 分钟** 采样一次（请求数、缓存命中率）\n- 首页「潮汐短链」一行新增 **24h 请求数** 与 **缓存命中率**\n- 跳转服务连续 2 次不可达会推送告警\n\n下一步可以：\n1. 把 D1 数据库的行数和写入量也加进来\n2. 设置“缓存命中率 < 80%”告警`);
  setBusy(sid, false);
}

// --- router -----------------------------------------------------------------------

const demoKeys: import("./externalAgent").ExternalKey[] = [];
let demoCurve = "interval";
let demoApproval = "yolo";
let demoGlobalMemory = "";
let demoBucketMinutes = 5;

// Demo metrics are already increments, so group directly without differencing.
function demoUsageCurve(raw: {t:number;v:number}[], daily = false, step = demoBucketMinutes * 60) {
  const points: {t:number;v:number}[] = [];
  let total = 0;
  let day = -1;
  for (const { t,v } of raw) {
    if (daily && day !== Math.floor((t+28800)/86400)) {
      day = Math.floor((t+28800)/86400);
      total = 0;
    }
    total += v;
    if (demoCurve === "cumulative") {
      points.push({ t, v:total });
      continue;
    }
    const start = step===86400 ? day*86400-28800 : t - t % step;
    const prev = points[points.length-1];
    if (prev?.t === start) prev.v += v;
    else points.push({ t:start, v });
  }
  return { mode:demoCurve, usageBucketMinutes:demoCurve==="interval"?demoBucketMinutes:undefined, total, points };
}

function demoUsage(edge:boolean, period:string|null) {
  const today=Math.floor((now()+28800)/86400)*86400-28800;
  const days=period==="30d"?30:period==="7d"?7:1;
  const step=days>1?3600:300;
  const end=period==="24h"?Math.floor(now()/step)*step:today+(period==="yesterday"?0:86400);
  const start=end-days*86400;
  const n=Math.floor((Math.min(now(),end)-start)/step);
  const samples=Array.from({length:n},(_,i)=>Math.max(0,Math.sin(i*0.13)+0.3*Math.sin(i*0.5)+0.3));
  const line=(values:number[],value:number)=>({value,points:values.map((v,i)=>({t:start+i*step,v}))});
  const sum=(values:number[])=>values.reduce((a,v)=>a+v,0);
  const bytes=samples.map(v=>Math.round(v*12e6*step/300)), band=bytes.map(v=>v*8/step);
  const req=samples.map(v=>Math.round(v*140)),hits=samples.map((v,i)=>v?85+9*Math.sin(i*0.23):0);
  const metrics=[["traffic","出站流量","B"],["bandwidth","峰值带宽","bps"],["request","请求数","次"],edge?["inbound","入站流量","B"]:["flux_hitrate","流量命中率","%"]].map(([metric,label,unit])=>({metric,label,unit}));
  const ranges=["today","yesterday","24h","7d"];
  if(!edge) ranges.push("30d");
  return {start,end,step,metrics,range:period||"today",ranges,area:edge?"":"china",fetchedAt:now(),series:{
    traffic:line(bytes,sum(bytes)),bandwidth:line(band,Math.max(0,...band)),request:line(req,sum(req)),
    ...(edge ? {inbound:line(bytes.map(v=>v/10),sum(bytes)/10)} : {flux_hitrate:line(hits,sum(hits.map((v,i)=>v*bytes[i]))/(sum(bytes)||1))}),
  }};
}

let demoModel = { modelProtocol: "openai", modelBaseUrl: "https://api.example.com/v1", hasApiKey: true, model: "demo-chat", models: ["demo-chat", "demo-reasoner"], thinkingLevel: "medium" };

let demoChannels: Channel[] = [
  { id: "chn_1", name: "我的 iPhone", type: "bark", config: { server: "https://api.day.app", key: "••••Q8xk" }, minSeverity: "warning", enabled: true, lastError: "", lastSentAt: iso(9400) },
  { id: "chn_2", name: "运维飞书群", type: "feishu", config: { webhook: "••••a91c" }, minSeverity: "critical", enabled: true, lastError: "", lastSentAt: iso(31000) },
];

function demoBoards(op:string,body:any){
  const key="ph.demo.shares";
  const sample:Board={id:"sample",projectId:"prj_lingxi",title:"灵犀写作 · 运行状态",enabled:true,architecture:true,tasks:true,path:"/status#demo_sample",origin:"",
    serverIds:["srv_hk1"],collectorIds:collectors.filter(c=>c.projectId==="prj_lingxi").map(c=>c.id),widgetIds:["w1","w2","w4","w8","w5","w7"],tiles:[]};
  const entries:Board[]=JSON.parse(localStorage.getItem(key)??"null")??[sample];
  if(op==="list")return entries;
  if(op==="read"){
    const b=entries.find(x=>x.enabled&&x.path==="/status#"+body.token);
    if(!b)throw Error("看板不存在或已停止分享");
    const pid=b.projectId;
    const allBoards=boards();
    const widgets=allBoards[pid]??[];
    const catalog=Object.values(allBoards).flat();
    const today=Math.floor((now()+28800)/86400);
    return {
      design:b.design,title:b.title,at:iso(0),tasks:b.tasks,logs:b.tasks?tasks.filter(t=>t.projectId===pid).reverse().slice(0,50):[],
      servers:servers.filter(s=>b.serverIds.includes(s.id)).map(s=>({id:s.id,name:s.name,host:"•••.•••.•••.•••",status:s.status,monitor:s.monitor})),
      services:collectors.filter(c=>b.collectorIds.includes(c.id)).map((c,k)=>({...c,days:Array.from({length:90},(_,i)=>({day:today+i-89,ok:288,warn:(i+7*k)%73===13?3:0,down:(i+5*k)%137===84?2:0}))})),
      graph:b.architecture?{resources:resources.filter(r=>r.projectIds.includes(pid)).map(r=>({...r,endpoint:""})),config:widgets.find(w=>w.type==="resources")?.config.topology}:null,
      cards:[...b.widgetIds.flatMap(id=>catalog.filter(w=>w.id===id)).map(w=>({id:w.id,style:b.design?.cards?.[w.id],title:w.title,type:w.type,unit:w.config?.unit,...w.data})),
        ...b.tiles.map(t=>{const id="tile:"+(t.projectId?t.projectId+":":"")+t.metric;return {id,...t,style:b.design?.cards?.[id],...(t.type==="chart"?chart(t.projectId||pid,[[t.metric,t.title]]):statData(t.projectId||pid,t.metric,"last"))}})],
    };
  }
  const id=body.board?.id||body.id;
  const i=entries.findIndex(x=>x.id===id);
  const prior=entries[i];
  if(op==="delete")entries.splice(i,1);
  else {
    const b:Board=body.board||prior;
    if(op==="disable")b.enabled=false;
    if(!b.enabled)b.path="";
    else if(!prior?.path||op==="rotate"||prior.origin!==b.origin||(!prior.tasks&&b.tasks))b.path="/status#demo_"+nid();
    if(i<0)entries.push({...b,id:nid()});else entries[i]=b;
  }
  localStorage.setItem(key,JSON.stringify(entries));
  return {ok:true};
}

export async function demoRequest(method: string, path: string, body: any): Promise<any> {
  await wait(120 + Math.random() * 160);
  const [p, qs] = path.split("?");
  const q = new URLSearchParams(qs ?? "");
  const seg = p.split("/").filter(Boolean); // ["api", ...]
  const mutation = method !== "GET";
  if (p==="/api/repository-links") {
    const { demoDelivery }=await import("./demoDelivery");
    return projects.flatMap(project=>{
      const data=demoDelivery(project,alerts,{op:"list"});
      return data.repos.map((r:any)=>{
        const release=data.releases.find((x:any)=>x.repoId===r.id && x.status==="success");
        return {...r,projectId:project.id,sha:release?.sha,version:release?.version};
      });
    });
  }
  if (seg[1]==="projects" && seg[3]==="delivery") {
    const { demoDelivery }=await import("./demoDelivery");
    return demoDelivery(projects.find(x=>x.id===seg[2])!,alerts,mutation?body:{op:"list"});
  }
  if(p==="/api/shared-boards")return demoBoards(mutation?body.op:"list",body);
  if(p==="/api/public/status")return demoBoards("read",body);
  if (seg[1]==="projects" && seg[3]==="widgets" && method==="POST" && body.type==="ranking") {
    const item=w("wdg_"+nid(),seg[2],body.title,"ranking",body.size,false,body.order,body.config,{});
    demoRankings.push(item);
    return item;
  }
  if (p==="/api/widgets/preview") {
    const original=[...overviewBoard(),...Object.values(boards()).flat()].find(w=>w.id===body.id);
    const lines=demoInputs(body.view.inputs??[],body.range);
    return original ? {...original.data,inputs:lines} : {series:lines};
  }
  if (seg[1]==="projects"&&seg[3]==="sources"&&mutation) {
    const id=body.id||"col_"+nid();
    const existing=collectors.find(c=>c.id===id);
    const item={id,projectId:seg[2],name:body.name,interval:body.interval,type:"command",enabled:true,metricPrefix:body.prefix,config:{command:body.command,editor:"source"},lastStatus:"ok",lastMessage:"示例数据",lastRun:iso(0),lastValues:{stars:123}};
    if(existing)Object.assign(existing,item);else collectors.push(item);
    M[seg[2]][body.prefix+"stars"]=[{t:now(),v:123}];
    return {id,status:"ok",values:item.lastValues};
  }
  if (seg[1]==="projects" && seg[3]==="widgets" && method==="POST" && body.type==="chart"){
    const item={...body,id:"wdg_"+nid(),projectId:seg[2]==="overview"?"":seg[2]};
    demoCharts.push(item);
    return demoChart(item);
  }
  if (seg[1]==="widgets" && mutation) {
    if(body?.view){demoViews.set(seg[2],body);return {ok:true}}
    const added=demoCharts.findIndex(w=>w.id===seg[2]);
    if(added>=0&&method==="DELETE"){demoCharts.splice(added,1);return {ok:true}}
    const index=demoRankings.findIndex(x=>x.id===seg[2]);
    if(index>=0) {
      if(method==="DELETE") demoRankings.splice(index,1);
      else Object.assign(demoRankings[index],body);
      return {ok:true};
    }
  }
  if (seg[1] === "external-agent" && seg[2] === "keys") {
    if (method === "GET") return { keys: [...demoKeys], credentials: projects.map(x => ({ id: x.id, name: x.name + " · 项目上报", kind: "ingest", target: x.id })) };
    if (!seg[3]) {
      const key = { ...body, id: nid(), createdAt: iso(0), expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() };
      demoKeys.push(key);
      return key;
    }
    const idx = demoKeys.findIndex(k => k.id === seg[3]);
    if (idx < 0) throw new Error("密钥不存在");
    if (method === "DELETE") { demoKeys.splice(idx, 1); return { ok: true }; }
    return { token: "demo_only_" + seg[3] };
  }

  if (seg[1]==="servers" && seg[3]==="live" && method==="POST") {
    const page=await demoRequest("GET","/api/servers/"+seg[2],null);
    const monitor=page.server.monitor;
    const samples=monitor ? [...page.samples,monitor] : page.samples;
    const lastRun=iso(0);
    for (const item of samples) {
      item.lastRun=lastRun;
      const source=collectors.find(c=>c.id===item.id);
      if(source) source.lastRun=lastRun;
    }
    return {...page,live:{total:samples.length,fresh:samples.length,lastRun}};
  }
  if (seg[1]==="servers" && seg.length===3 && !mutation) {
    const server=servers.find(s=>s.id===seg[2]);
    if(!server) throw new Error("服务器不存在");
    const rows=projects.filter(p=>server.projectIds.includes(p.id)).map(p=>{
      const row=summary(p);
      return {id:p.id,name:p.name,status:row.status,openAlerts:row.openAlerts,resources:row.resources.filter(r=>r.serverId===server.id&&!["server","cdn","domain","origin"].includes(r.kind)),collectors:row.collectors};
    });
    return {server,projects:rows,samples:collectors.filter(c=>c.type==="docker" && c.config.serverId===server.id && server.projectIds.includes(c.projectId))};
  }
  if (p === "/api/update") {
    if (method==="POST") demoUpgrade=Date.now();
    const age=Date.now()-demoUpgrade;
    const phase=!demoUpgrade?"idle":age<1600?"downloading":age<3400?"restarting":"done";
    return {current:phase==="done"?"demo.2":"demo",latest:"demo.2",available:!demoUpgrade,phase,target:"demo.2",message:phase==="downloading"?"正在下载安装包…":phase==="restarting"?"正在重启服务…":"演示升级已完成"};
  }
  if (p === "/api/ping") return { app: "pilothouse", version: "demo", name: "demo" };
  if (p === "/api/overview") {
    const open = alerts.filter((a) => a.status === "firing");
    const t24: Record<string, number> = {};
    tasks.forEach((t) => {
      t24[t.status] = (t24[t.status] ?? 0) + 1;
      t24.total = (t24.total ?? 0) + 1;
    });
    return {
      kpi: {
        projects: projects.length,
        projectStatus: projects.reduce<Record<string,number>>((out,p) => { const key = status[p.id]; out[key] = (out[key] || 0) + 1; return out; }, {}),
        servers: servers.length,
        serverStatus: { ok: 2, warn: 1 },
        openAlerts: open.length,
        criticalAlerts: open.filter((a) => a.severity === "critical").length,
        tasks24h: t24,
        collectors: { ok: 12, warn: 1, total: 13 },
      },
      projects: projects.map(p => {
        const row = summary(p);
        return { ...row, project: { ...row.project, ingestToken: undefined, memory: "", memorySources: [] } };
      }),
      board: overviewBoard(),
      activity,
      alerts: alerts.filter((a) => a.status !== "resolved"),
      servers: servers.map((s) => ({ id: s.id, name: s.name, status: s.status, host: s.host })),
    };
  }
  if (p === "/api/projects" && method === "POST") {
    const project = { id: "prj_" + nid(), name: body.name, description: body.description, order: projects.length,
      color: "", memory: "", tags: [], memorySources: [], ingestToken: "ing_demo", createdAt: iso(0), updatedAt: iso(0) };
    status[project.id] = "unknown";
    projects.push(project);
    return project;
  }
  if (p === "/api/projects" && !mutation) return projects.map(summary);
  if (seg[1] === "projects" && seg[3] === "live" && method === "POST") {
    const project = await demoRequest("GET", "/api/projects/" + seg[2] + "?" + q, null);
    const total = project.collectors.filter((c: { enabled: boolean; type: string }) => c.enabled && c.type !== "push").length;
    return { ...project, live: { total, fresh: total, lastRun: iso(0) } };
  }
  if (seg[1] === "projects" && seg[5] === "cdn-usage" && !mutation) return demoUsage(resources.find(r=>r.id===seg[4])?.provider==="edgeone",q.get("range"));
  if (seg[1]==="projects" && seg[5]==="usage" && !mutation) {
    const item=resources.find(r=>r.id===seg[4]&&r.projectIds.includes(seg[2]));
    if(item?.detail?.metrics?.length){
      const key=boardRange(q.get("range")||"24h"),hours=rangeHours(key);
      const series=Object.fromEntries(item.detail.metrics.map(({metric}:{metric:string})=>{
        const points=range(seg[2],metric,hours);
        return [metric,{points,value:points[points.length-1]?.v}];
      }));
      return {...item.detail,title:item.detail.title||"资源趋势",range:key,ranges:["1h","6h","24h","7d","30d"],series,start:now()-hours*3600,end:now(),fetchedAt:now()};
    }
    return item?.kind==="cdn"||item?.kind==="frontend"?demoUsage(item.provider==="edgeone",q.get("range")):{};
  }
  if (seg[1] === "projects" && seg[3] === "topology" && !mutation) {
    const project=seg[2];
    const topology=boards()[project]?.find(w => w.config?.topology)?.config.topology;
    const metrics:Record<string,string>={prj_lingxi:"cdn.traffic_mb_5m",prj_mira:"eo.traffic_mb_5m"};
    if (metrics[project]) return {topology:{...topology,daily_totals:false,
      groups:topology?.groups ?? [{name:"网站",resource_ids:["res_m1"],traffic_metric:metrics[project]}]}};
    return {topology};
  }
  if (seg[1] === "projects" && seg[2] && !mutation) {
    const proj = projects.find((x) => x.id === seg[2]);
    if (!proj) throw new Error("项目不存在");
    return {
      summary: summary(proj),
      collectors: collectors.filter((c) => c.projectId === proj.id),
      rules: proj.id === "prj_beidou" ? [{ id: "rul_disk", projectId: proj.id, name: "sh-core-2 磁盘偏高", metric: "srv.sh2.disk_pct", op: ">", threshold: 85, for: 2, severity: "warning", enabled: true }] : [],
      actions:
        proj.id === "prj_lingxi"
          ? [
              { id: "act_1", projectId: proj.id, name: "重启 lingxi-worker", description: "修复后使用；手册要求等 skill 任务全部结束", target: "srv_hk1", command: "cd /srv/lingxi && docker compose restart lingxi-worker", guard: "no_running_tasks", guardGroup: "skill", lastRun: iso(20400), lastResult: "exit=0\n Container lingxi-worker  Restarting\n Container lingxi-worker  Started" },
              { id: "act_2", projectId: proj.id, name: "查看 worker 最近日志", description: "", target: "srv_hk1", command: "docker logs lingxi-worker --since 10m | tail -80", guard: "none", guardGroup: "", lastResult: "" },
            ]
          : [],
      alerts: alerts.filter((a) => a.projectId === proj.id),
      servers: servers.filter((s) => s.projectIds.includes(proj.id)),
      board: boards(boardRange(q.get("range")))[proj.id] ?? [],
      metrics: Object.keys(M[proj.id] ?? {}),
      ingestUrl: "https://pilot.example.com/api/ingest/" + proj.id,
    };
  }
  if (p.startsWith("/api/boards/")) return seg[2] === "overview" ? overviewBoard(boardRange(q.get("range"))) : boards()[seg[2]] ?? [];
  if (seg[1]==="resources" && method==="PATCH") {
    const item=resources.find(r=>r.id===seg[2]);
    if(!item) throw new Error("资源不存在");
    if(body.serverId!==undefined) item.serverId=body.serverId;
    if(body.endpoint!==undefined) item.endpoint=body.endpoint;
    if(body.detail!==undefined) item.detail=body.detail;
    return {ok:true};
  }
  if (seg[1]==="collectors" && seg[3]==="history" && !mutation) {
    const c=collectors.find(x=>x.id===seg[2]);
    const sv=servers.find(x=>x.monitor?.id===seg[2]);
    if(!c)throw new Error("采集器不存在");
    const history=Object.fromEntries(["cpu_pct","mem_pct","mem_used_mb","disk_pct","net_rx_kbps","net_tx_kbps"].map(k=>[k,range(c.projectId,c.metricPrefix+k,rangeHours(boardRange(q.get("range"))))]));
    history.mem_used_mb=history.mem_pct.map(p=>({...p,v:p.v*79.4}));
    return {...c,...sv?.monitor,host:sv?.name,project:projects.find(x=>x.id===c.projectId)?.name,series:history,logs:[{at:c.lastRun,status:c.status,durationMs:380,message:c.message}]};
  }
  if (p === "/api/servers" && !mutation) return servers;
  if (p === "/api/alerts") {
    const st = q.get("status");
    return alerts.filter((a) => !st || a.status === st || (st === "open" && a.status !== "resolved"));
  }
  if (p === "/api/activity") return activity;
  if (p === "/api/tasks") return [...tasks].reverse().filter((t) => !q.get("project") || t.projectId === q.get("project"));
  if (seg[1] === "channels") {
    if (!mutation) return demoChannels;
    if (seg[3] === "test") return { demo:true, sent:false };
    const id = seg[2] ?? "chn_" + nid();
    const prev = demoChannels.find(c => c.id === id);
    if (method === "DELETE") {
      demoChannels = demoChannels.filter(c => c.id !== id);
      return { ok:true };
    }
    const secrets = { ...prev?.secrets };
    for (const [key, value] of Object.entries(body.secrets ?? {})) {
      if (value) secrets[key] = "••••";
      else delete secrets[key];
    }
    const next = { enabled:body.type !== "script", lastError:"", ...prev, ...body, secrets, id };
    if (next.type !== "script" && body.config)
      next.config = Object.fromEntries(Object.keys(body.config).map(k => [k,"••••"]));
    demoChannels = prev ? demoChannels.map(c => c.id === id ? next : c) : [...demoChannels, next];
    return { id };
  }
  if (p === "/api/settings") {
    if (mutation && typeof body?.globalMemory === "string") demoGlobalMemory = body.globalMemory.trim();
    if (mutation && ["yolo", "write", "always-ask"].includes(body?.approvalMode)) demoApproval = body.approvalMode;
    if (mutation && body?.usageCurve) demoCurve=body.usageCurve;
    if (mutation && usageBucketOptions.includes(body?.usageBucketMinutes)) demoBucketMinutes=body.usageBucketMinutes;
    if (mutation && body?.modelProtocol) {
      const { modelProtocol, modelBaseUrl, model, models, thinkingLevel } = body;
      const hasApiKey = !!body.modelApiKey || (demoModel.hasApiKey && demoModel.modelBaseUrl === modelBaseUrl);
      demoModel = { modelProtocol, modelBaseUrl, model, models, thinkingLevel, hasApiKey };
    }
    return { engine: "auto", globalMemory: demoGlobalMemory, usageCurve:demoCurve, usageBucketMinutes:demoBucketMinutes, ...demoModel, ompPath: "/root/.bun/bin/omp", defaultInterval: 300, instanceName: "pilothouse-hk", publicUrl: "https://43-154-x-x.sslip.io", approvalMode: demoApproval, updateAPI:1, version: "demo", detectedUrl: "https://43-154-x-x.sslip.io" };
  }
  if (p === "/api/settings/models/discover") {
    const byProtocol: Record<string, string[]> = {
      openai: ["demo-chat", "demo-reasoner"], responses: ["demo-responses", "demo-mini"],
      anthropic: ["demo-sonnet", "demo-haiku"], gemini: ["demo-flash", "demo-pro"],
    };
    return { models: byProtocol[body.modelProtocol] ?? byProtocol.openai, baseUrl: body.baseUrl };
  }
  if (p === "/api/agent/status") return { engine: "omp", ompPath: "/root/.bun/bin/omp", ompVersion: "omp 19.7.1", installing: false, log: "", exitErr: "" };
  if (p === "/api/metrics" && q.get("display")==="daily") {
    const start=Math.floor((now()+28800)/86400)*86400-28800;
    const hours=rangeHours(boardRange(q.get("range")));
    const from=q.has("range") ? now()-hours*3600 : start;
    const raw=range(q.get("project")??"", q.get("metric")??"",hours+24,Infinity);
    const result=demoUsageCurve(demoCurve==="interval"?raw.filter(p=>p.t>=from):raw, true);
    const total=raw.filter(p=>p.t>=start).reduce((sum,p)=>sum+p.v,0);
    const points=demoCurve==="interval"?result.points:result.points.filter(p=>p.t>=from);
    return {...result,from,to:now(),total,points};
  }
  if (p === "/api/metrics"&&!q.get("metric")) return Object.keys(M[q.get("project")??""]??{});
  if (p === "/api/metrics") return range(q.get("project") ?? "", q.get("metric") ?? "", q.get("range")==="1h"?1:q.get("range")==="7d"?168:24,Number(q.get("points"))||160);

  // agent sessions
  if (p === "/api/agent/sessions" && method === "GET") {
    const needle=(q.get("q")||"").toLowerCase();
    const list=sessions.filter(s=>(q.get("all")==="1" || s.projectId===(q.get("project")||"")) && s.title.toLowerCase().includes(needle))
      .sort((a,b)=>Date.parse(b.updatedAt||b.createdAt)-Date.parse(a.updatedAt||a.createdAt));
    const start=q.get("before")? list.findIndex(s=>s.id===q.get("before"))+1:0;
    return list.slice(start,start+(Number(q.get("limit"))||12)).map(s=>({id:s.id,projectId:s.projectId,title:s.title,createdAt:s.createdAt,updatedAt:s.updatedAt||s.createdAt,items:s.items.length,turns:s.items.filter((i:ChatItem)=>i.role==='user').length}));
  }
  if (p === "/api/agent/sessions" && method === "POST") {
    const s = { id: "ses_demo_" + nid(), projectId: body?.projectId ?? "", title: "", items: [] as any[], createdAt: new Date().toISOString(), busy: false, stage: undefined as any };
    sessions.push(s);
    return s;
  }
  if (seg[1] === "agent" && seg[2] === "sessions" && seg[3]) {
    const s = sessions.find((x) => x.id === seg[3]);
    if (!s) throw new Error("会话不存在");
    if (seg.length === 4 && method === "DELETE") {
      sessions.splice(sessions.indexOf(s),1);
      return { ok:true };
    }
    if (seg.length === 4 && method === "PATCH") {
      s.title = body.title.trim();
      return { ok:true };
    }
    if (seg.length === 4 && method === "GET") {
      const end=q.get("before") ? s.items.findIndex((i:ChatItem)=>i.id===q.get("before")) : s.items.length;
      if (end < 0) throw new Error("更早的记录已不在保留范围内");
      let start=end;
      if(q.has("limit") && !q.has("turns")) start=Math.max(0,end-(Number(q.get("limit"))||12));
      else {
        let turns=(Number(q.get("turns"))||6)+(s.busy&&!q.has("before")?1:0);
        while(start>0 && turns>0) if(s.items[--start].role==="user") turns--;
      }
      return {session:{...s,items:s.items.slice(start,end)},busy:s.busy,hasMore:start>0};
    }
    if (seg[4] === "prompt") {
      pushItem(s.id, { id: nid(), role: "user", text: body.text, at: new Date().toISOString() });
      if (!s.title) s.title = String(body.text).slice(0, 40);
      runDemoAgent(s.id, body.text);
      return { ok: true };
    }
    if (seg[4] === "answer") {
      const item = s.items.find((x: any) => x.id === body.requestId);
      if (item) pushItem(s.id, { ...item, ask: { ...item.ask, answered: true, answer: body.answer } });
      if (pendingAsk && pendingAsk.reqId === body.requestId) {
        pendingAsk = null;
        continueDemo(s.id, body.answer);
      }
      return { ok: true };
    }
    if (seg[4] === "relay") return { result: "HTTP 200 Successfully logged in." };
    if (seg[4] === "abort") {
      setBusy(s.id, false);
      return { ok: true };
    }
    return { ok: true };
  }
  if (mutation) return { ok: true, demo: true };
  return [];
}

export function demoSubscribe(path: string, fn: Listener): () => void {
  if (!listeners.has(path)) listeners.set(path, new Set());
  listeners.get(path)!.add(fn);
  return () => listeners.get(path)?.delete(fn);
}
