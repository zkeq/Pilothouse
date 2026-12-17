import { ProjectTraffic } from "../components/Architecture";
import { projectGraph } from "../lib/architecture";
import { useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Clock3, ChevronDown, ArrowLeft, Bot, Copy, Play, Trash2, RefreshCw, ShieldCheck, ShieldAlert, Pencil, Check, Activity, Network, ChevronRight, LayoutGrid, Loader2, FileText, MoreHorizontal } from "lucide-react";
import { boardRange, boardRanges } from "../lib/boardRange";
import { useProject, useTasks, useInvalidate } from "../lib/queries";
import { del, patch, post } from "../lib/api";
import { cx, fmtNum, kindLabel, providerLabel, relTime, statusLabel } from "../lib/format";
import type { Action, Collector, ProjectDetail, Widget } from "../lib/types";
import { Empty, Field, Lamp, Modal, Skel, StatusIcon, StatusPill, Tabs, Toggle, toast } from "../components/ui";
import { WidgetStudio } from "../components/WidgetStudio";
import { SourceEditor } from "../components/SourceEditor";
import { WidgetBody, WidgetCard, viewStyle } from "../components/Widget";
import { RankingEditor } from "../components/Ranking";
import { TopologyView, KindIcon } from "../components/Topology";
import { AgentChat } from "../components/AgentChat";
import { Markdown } from "../components/Markdown";
import { LiveIndicator } from "../components/LiveIndicator";

type Tab = "board" | "resources" | "collectors" | "tasks" | "alerts" | "memory" | "agent";

const SIZES: Widget["size"][] = ["sm", "md", "lg", "xl"];

function ProjectOverview({ d, onTab }: { d: ProjectDetail; onTab: (tab: Tab) => void }) {
  const { resources, collectors, tasks24h, openAlerts, lastActivity } = d.summary;
  const graph=d.board.find(w=>w.type==="resources" && w.config?.topology);
  const healthy = collectors.filter(c => c.status === "ok").length;
  const facts: [Tab, string, string | number][] = [
    ["resources", "关联资源", resources.length],
    ["collectors", "正常采集器", healthy + " / " + collectors.length],
    ["tasks", "24h 任务成功", (tasks24h.success ?? 0) + " / " + (tasks24h.total ?? 0)],
    ["alerts", "未处理告警", openAlerts],
  ];
  return (
    <div className={graph?.config.view?.columns?"project-overview custom-span":"project-overview"} style={viewStyle(graph)}>
      <section className="panel architecture">
        <div className="dash-title">
          <h2><Network />项目架构</h2>
          <button onClick={() => onTab("resources")}>链路与资源 <ChevronRight size={14} /></button>
        </div>
        <div className="architecture-body" style={{height:graph?.config.view?.height,overflow:graph?.config.view?.height?"auto":undefined}}>
          {graph?.config.view?.code ? <WidgetBody w={graph}/> : <TopologyView projectId={d.summary.project.id} servers={d.servers} samples={d.collectors} config={projectGraph(d.board)} resources={resources} collectors={collectors} />}
        </div>
      </section>
      <section className="panel project-summary">
        <div className="dash-title"><h2><Activity />运行概况</h2><StatusPill status={d.summary.status} /></div>
        <div className="project-facts">
          {facts.map(([tab, label, value]) => (
            <button key={tab} onClick={() => onTab(tab)}>
              <span>{label}</span>
              <strong style={{color: tab === "alerts" && openAlerts ? "var(--down)" : undefined}}>{value}</strong>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
        {lastActivity && <div className="project-recent" title={lastActivity.text}>
          <time>{relTime(lastActivity.at)}</time> · {lastActivity.text}
        </div>}
      </section>
    </div>
  );
}

function Board({ d, onTab, editRanking }: { d: ProjectDetail; onTab: (tab: Tab) => void; editRanking:(w:Widget)=>void }) {
  const inv = useInvalidate();
  const graph = projectGraph(d.board);
  const traffic = d.board.find(w=>w.type==="chart" && w.config?.placement==="traffic");
  const feature = d.board.find(w=>w!==traffic && w.type==="chart" && w.config?.featured);
  const customTrends = feature?.config.view?.columns || traffic?.config.view?.columns;
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      inv("project", "overview");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <div className="stack project-board" style={{ gap: 16 }}>
      <ProjectOverview d={d} onTab={onTab} />
      {(traffic || feature || graph?.groups.some(g=>g.traffic_metric || g.requests_metric)) && <div className={customTrends?"project-trends custom-trends":"project-trends"}
        style={{"--remaining": 12 - customTrends || 12} as CSSProperties}>
        {feature && <WidgetCard w={feature} onPin={()=>act(()=>patch("/api/widgets/"+feature.id,{pinned:!feature.pinned}))}/>}
        {traffic ? <WidgetCard w={traffic} onDelete={()=>confirm("删除此图并恢复架构的默认流量图？") && act(()=>del(`/api/widgets/${traffic.id}`))}/> : graph && <ProjectTraffic config={graph} project={d.summary.project.id} />}
      </div>}
      {d.board.length === 0 ? (
        <Empty
          icon={<LayoutGrid size={28} />}
          title="面板还是空的"
          action={
            <button className="btn primary" onClick={() => onTab("agent")}>
              <Bot size={15} /> 让 Agent 搭面板
            </button>
          }
        >
          面板由 Agent 根据你的需求生成：数值、趋势图、在线状态、任务进度，甚至自定义 React 组件。例如“给我看最近 24 小时访问人数和流量，后端容器内存，以及 skill 任务完成情况”。
        </Empty>
      ) : (
        <div className="grid">
          {d.board.filter(w => w!==traffic && w!==feature && !(graph && w.type === 'resources' && w.config?.topology)).map((w) => (
            <WidgetCard
              key={w.id}
              w={w}
              onEdit={w.type==="ranking" ? ()=>editRanking(w) : undefined}
              onPin={() => act(() => patch(`/api/widgets/${w.id}`, { pinned: !w.pinned }))}
              onResize={() => act(() => patch(`/api/widgets/${w.id}`, { size: SIZES[(SIZES.indexOf(w.size) + 1) % SIZES.length] }))}
              onDelete={() => confirm(`删除组件「${w.title}」？`) && act(() => del(`/api/widgets/${w.id}`))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Resources({ d }: { d: ProjectDetail }) {
  const inv = useInvalidate();
  const rs = d.summary.resources;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="panel">
        <div className="panel-body" style={{ paddingTop: 14 }}>
          <TopologyView projectId={d.summary.project.id} servers={d.servers} samples={d.collectors} config={projectGraph(d.board)} resources={rs} collectors={d.summary.collectors} />
        </div>
      </div>
      {rs.length > 0 && (
        <div className="panel table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>角色</th>
                <th>名称</th>
                <th>厂商</th>
                <th>地址 / 位置</th>
                <th className="hide-sm">备注</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rs.map((r) => {
                const sv = d.servers.find((s) => s.id === r.serverId);
                return (
                  <tr key={r.id}>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <KindIcon kind={r.kind} /> {kindLabel[r.kind] ?? r.kind}
                      </span>
                    </td>
                    <td>{r.name}</td>
                    <td>{providerLabel[r.provider] ?? r.provider}</td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {r.endpoint}
                      {sv && (
                        <span className="muted">
                          {r.endpoint ? " · " : ""}
                          {sv.name}
                          {r.container ? " / " + r.container : ""}
                        </span>
                      )}
                      {r.projectIds.length > 1 && <span className="pill" style={{ marginLeft: 6 }}>共享 {r.projectIds.length} 个项目</span>}
                    </td>
                    <td className="muted hide-sm">{r.notes || Object.entries(r.meta ?? {}).map(([k, v]) => `${k}=${v}`).join(" · ")}</td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        className="btn ghost sm icon"
                        aria-label="移除资源"
                        onClick={async () => {
                          if (!confirm(`移除资源「${r.name}」？`)) return;
                          await del(`/api/resources/${r.id}`).catch((e) => toast(e.message, "error"));
                          inv("project", "overview");
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const INTERVALS = [60, 120, 300, 600, 900, 1800, 3600];
const ivLabel = (s: number) => (s < 60 ? `${s} 秒` : s < 3600 ? `${s / 60} 分钟` : `${s / 3600} 小时`);
const typeLabel: Record<string, string> = { http: "HTTP 探测", server: "服务器健康", docker: "Docker 容器", command: "命令", ssh_command: "远程命令", push: "外部推送" };

function CollectorRow({ c }: { c: Collector }) {
  const inv = useInvalidate();
  const [running, setRunning] = useState(false);
  const upd = async (body: any) => {
    try {
      await patch(`/api/collectors/${c.id}`, body);
      inv("project");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const run = async () => {
    setRunning(true);
    try {
      const r = await post<any>(`/api/collectors/${c.id}/run`);
      toast(`${c.name}：${statusLabel[r.status] ?? r.status} · ${r.message ?? ""}`, r.status === "down" ? "error" : "info");
      inv("project", "overview");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setRunning(false);
    }
  };
  const vals = Object.entries(c.lastValues ?? {}).slice(0, 8);
  return (
    <div className="list-item" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
      <div style={{ paddingTop: 3 }}>
        <StatusIcon status={c.enabled ? c.lastStatus : "unknown"} size={16} />
      </div>
      <div className="grow" style={{ minWidth: 220 }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontWeight: 500 }}>{c.name}</b>
          <span className="chip">{typeLabel[c.type] ?? c.type}</span>
          {c.metricPrefix && <span className="chip mono">{c.metricPrefix}*</span>}
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
          {c.lastMessage || "等待首次采集"}
        </div>
        {vals.length > 0 && (
          <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
            {vals.map(([k, v]) => (
              <span key={k} className="chip mono" style={{ fontSize: 11 }}>
                {k} <span style={{ color: "var(--text)" }}>{fmtNum(v)}</span>
              </span>
            ))}
          </div>
        )}
        {(c.config?.command || c.config?.url) && (
          <div className="code-block" style={{ marginTop: 8, fontSize: 11 }}>
            {c.config.command || c.config.url}
          </div>
        )}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className="muted mono" style={{ fontSize: 11 }}>
          {relTime(c.lastRun)}
        </span>
        {c.config?.editor==="source" && <SourceEditor projectId={c.projectId} existing={c}/>}
        {c.type !== "push" && (
          <select className="select" style={{ width: 104, height: 30, fontSize: 12 }} value={c.interval} onChange={(e) => upd({ interval: Number(e.target.value) })} aria-label="采集周期">
            {[...new Set([...INTERVALS, c.interval])].sort((a, b) => a - b).map((s) => (
              <option key={s} value={s}>
                每 {ivLabel(s)}
              </option>
            ))}
          </select>
        )}
        <Toggle on={c.enabled} onChange={(v) => upd({ enabled: v })} label="启用" />
        {c.type !== "push" && (
          <button className="btn sm" onClick={run} disabled={running}>
            {running ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} 采集
          </button>
        )}
        <button
          className="btn ghost sm icon"
          aria-label="删除采集器"
          onClick={async () => {
            if (!confirm(`删除采集器「${c.name}」？历史数据会保留。`)) return;
            await del(`/api/collectors/${c.id}`).catch((e) => toast(e.message, "error"));
            inv("project", "overview");
          }}
        >
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

function Tasks({ d }: { d: ProjectDetail }) {
  const { data: tasks, isLoading } = useTasks(d.summary.project.id);
  const token = d.summary.project.ingestToken ?? "";
  const curl = `curl -X POST ${d.ingestUrl}/tasks \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"externalId":"run-001","name":"日报生成","group":"skill","status":"running","progress":40}'`;
  const t = d.summary.tasks24h;
  const progressWidget: Widget = { id: "tmp", projectId: d.summary.project.id, title: "", type: "progress", size: "lg", pinned: false, order: 0, config: {}, data: { counts: t, hourly: undefined } };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="split">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">最近 24 小时</div>
          </div>
          <div className="panel-body">
            <WidgetBody w={progressWidget} />
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">任务上报接口</div>
            <button className="btn ghost sm" disabled={!token} onClick={async () => {
              try { await navigator.clipboard.writeText(curl.replace(/\\\n\s+/g, " ")); toast("已复制含密钥的命令，请勿发送到对话中"); }
              catch { toast("当前浏览器不允许访问剪贴板", "error"); }
            }}>
              <Copy size={12} /> 复制完整命令（含密钥）
            </button>
          </div>
          <div className="panel-body stack" style={{ gap: 8 }}>
            <div className="muted" style={{ fontSize: 12.5 }}>
              <button className="btn sm" disabled={!token} onClick={async () => {
                try { await navigator.clipboard.writeText(token); toast("已复制上报密钥，请勿发送到对话中"); }
                catch { toast("无法访问剪贴板", "error"); }
              }}>复制上报密钥</button> 业务系统在任务开始、进度变化、结束时调用。<span className="mono">status</span> 为 queued / running / success / failed，失败会立即推送。
            </div>
            <div className="code-block" style={{ fontSize: 11 }}>
              {token ? curl.replace(token, "$PILOTHOUSE_INGEST_TOKEN") : curl}
            </div>
          </div>
        </div>
      </div>
      <div className="panel">
        {isLoading ? (
          <div className="panel-body">
            <Skel h={120} />
          </div>
        ) : !tasks?.length ? (
          <div className="panel-body muted">还没有任务上报。把上面的接口加到你的任务执行代码里，或者让 Agent 帮你改。</div>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>任务</th>
                  <th>分组</th>
                  <th>状态</th>
                  <th>进度</th>
                  <th className="hide-sm">信息</th>
                  <th>更新</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((x) => (
                  <tr key={x.id}>
                    <td>{x.name || x.externalId}</td>
                    <td className="muted">{x.group}</td>
                    <td>
                      <span className={cx("pill", x.status === "success" ? "ok" : x.status === "failed" ? "down" : x.status === "running" ? "accent" : "")}>{statusLabel[x.status]}</span>
                    </td>
                    <td className="mono tnum">{x.progress.toFixed(0)}%</td>
                    <td className="muted hide-sm" style={{ maxWidth: 320 }}>
                      {x.message}
                    </td>
                    <td className="muted mono" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>
                      {relTime(x.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Alerts({ d }: { d: ProjectDetail }) {
  const inv = useInvalidate();
  const op = async (id: string, o: string) => {
    await post(`/api/alerts/${id}/${o}`).catch((e) => toast(e.message, "error"));
    inv("project", "overview", "alerts");
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="panel">
        {d.alerts.length === 0 ? (
          <div className="panel-body muted">没有告警记录。采集器连续失败、业务任务失败、指标越过阈值时会在这里出现并推送。</div>
        ) : (
          d.alerts.map((a) => (
            <div className="list-item" key={a.id} style={{ flexWrap: "wrap" }}>
              <StatusIcon status={a.status === "resolved" ? "ok" : a.severity === "critical" ? "down" : "warn"} size={16} />
              <div className="grow" style={{ minWidth: 200 }}>
                <div>
                  {a.title} {a.count > 1 && <span className="muted mono">×{a.count}</span>}
                </div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {a.message}
                </div>
              </div>
              <StatusPill status={a.status === "resolved" ? "ok" : a.status === "acked" ? "warn" : "down"}>{statusLabel[a.status]}</StatusPill>
              <span className="muted mono" style={{ fontSize: 11 }}>
                {relTime(a.createdAt)}
              </span>
              {a.status === "firing" && (
                <button className="btn sm" onClick={() => op(a.id, "ack")}>
                  确认
                </button>
              )}
              {a.status !== "resolved" && (
                <button className="btn sm ghost" onClick={() => op(a.id, "resolve")}>
                  关闭
                </button>
              )}
            </div>
          ))
        )}
      </div>
      {d.rules.length > 0 && (
        <>
          <div className="section-title" style={{ margin: "8px 0 0" }}>
            阈值规则
          </div>
          <div className="panel">
            {d.rules.map((r) => (
              <div className="list-item" key={r.id}>
                <ShieldAlert size={15} color={r.severity === "critical" ? "var(--down)" : "var(--warn)"} />
                <div className="grow">
                  <div>{r.name}</div>
                  <div className="muted mono" style={{ fontSize: 12 }}>
                    {r.metric} {r.op} {r.threshold}
                    {r.for > 1 ? ` · 连续 ${r.for} 次` : ""}
                  </div>
                </div>
                <button
                  className="btn ghost sm icon"
                  aria-label="删除规则"
                  onClick={async () => {
                    await del(`/api/rules/${r.id}`).catch((e) => toast(e.message, "error"));
                    inv("project");
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ActionRow({ a, running }: { a: Action; running: number }) {
  const inv = useInvalidate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState("");
  const run = async () => {
    setBusy(true);
    try {
      const r = await post<{ output: string }>(`/api/actions/${a.id}/run`);
      setOut(r.output);
      inv("project", "activity");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const guarded = a.guard === "no_running_tasks";
  return (
    <div className="list-item" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
      <div style={{ paddingTop: 2 }}>{guarded ? <ShieldCheck size={16} color="var(--ok)" /> : <Play size={15} color="var(--accent)" />}</div>
      <div className="grow" style={{ minWidth: 220 }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontWeight: 500 }}>{a.name}</b>
          {guarded && <span className="pill ok">仅在无运行中任务时执行{a.guardGroup ? ` (${a.guardGroup})` : ""}</span>}
        </div>
        {a.description && <div className="muted" style={{ fontSize: 12.5 }}>{a.description}</div>}
        <div className="code-block" style={{ marginTop: 6, fontSize: 11 }}>
          [{a.target}] {a.command}
        </div>
        {(out || a.lastResult) && (
          <div className="code-block" style={{ marginTop: 6, fontSize: 11, maxHeight: 180 }}>
            {out || a.lastResult}
          </div>
        )}
        {a.lastRun && <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>上次执行 {relTime(a.lastRun)}</div>}
      </div>
      <button className="btn sm" onClick={() => setConfirming(true)} disabled={busy}>
        {busy ? <Loader2 size={13} className="spin" /> : <Play size={13} />} 执行
      </button>
      {confirming && (
        <Modal
          title={`执行「${a.name}」？`}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setConfirming(false)}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  setConfirming(false);
                  run();
                }}
              >
                执行
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 10 }}>
            <div className="code-block">{a.command}</div>
            {guarded && (
              <div className={cx("notice", running > 0 && "warning")}>
                {running > 0 ? `当前有 ${running} 个任务未结束，服务端会拒绝执行。` : "当前没有运行中的任务，可以执行。"}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Memory({ d, onAgent }: { d: ProjectDetail; onAgent: () => void }) {
  const p = d.summary.project;
  const inv = useInvalidate();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(p.memory);
  const save = async () => {
    try {
      await patch(`/api/projects/${p.id}`, { memory: text });
      setEditing(false);
      inv("project");
      toast("项目记忆已保存");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const running = (d.summary.tasks24h.running ?? 0) + (d.summary.tasks24h.queued ?? 0);
  return (
    <div className="split">
      <div className="panel">
        <div className="panel-head">
          <div className="panel-title">
            <FileText size={13} /> 项目记忆 · 运维手册
          </div>
          {editing ? (
            <div className="row" style={{ gap: 6 }}>
              <button className="btn ghost sm" onClick={() => (setEditing(false), setText(p.memory))}>
                取消
              </button>
              <button className="btn primary sm" onClick={save}>
                <Check size={13} /> 保存
              </button>
            </div>
          ) : (
            <button className="btn ghost sm" onClick={() => (setText(p.memory), setEditing(true))}>
              <Pencil size={13} /> 编辑
            </button>
          )}
        </div>
        <div className="panel-body">
          {editing ? (
            <textarea className="textarea mono" style={{ minHeight: 380, fontSize: 12.5 }} value={text} onChange={(e) => setText(e.target.value)} />
          ) : p.memory ? (
            <div className="msg-assistant">
              <Markdown text={p.memory.replace(/<!-- source:.*?-->/g, "")} />
            </div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              <div className="muted" style={{ fontSize: 13 }}>
                这里存放项目的部署方式、排障方法与操作规则。Agent 每次进入这个项目都会先读它。最常见的做法：让开发 Agent（如 Codex）把运维约定写进仓库里的 AGENTS.md，然后让这里的 Agent 导入。
              </div>
              <button className="btn" style={{ alignSelf: "flex-start" }} onClick={onAgent}>
                <Bot size={14} /> 让 Agent 导入项目文档
              </button>
            </div>
          )}
          {(p.memorySources?.length ?? 0) > 0 && (
            <div className="row wrap" style={{ gap: 6, marginTop: 14 }}>
              {p.memorySources!.map((s) => (
                <span className="chip mono" key={s.path} style={{ fontSize: 11 }}>
                  {s.serverId ? s.serverId + ":" : ""}
                  {s.path} · {relTime(s.loadedAt)}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="stack" style={{ gap: 12 }}>
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">
              <ShieldCheck size={13} /> 运维动作
            </div>
          </div>
          {d.actions.length === 0 ? (
            <div className="panel-body muted" style={{ fontSize: 12.5 }}>
              Agent 会把记忆中的规则落实为带前置条件的动作，例如“修复后等 skill 任务全部结束再重启 worker”。
            </div>
          ) : (
            d.actions.map((a) => <ActionRow key={a.id} a={a} running={running} />)
          )}
        </div>
      </div>
    </div>
  );
}

export default function ProjectPage() {
  const { id, tab: tabParam } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const range = boardRange(params.get("range"));
  const { data: d, isLoading, isPlaceholderData, error } = useProject(id);
  const tab = (tabParam as Tab) || "board";
  const setTab = (t: Tab) => nav({pathname: `/projects/${id}${t === "board" ? "" : "/" + t}`, search: params.toString()}, { replace: true });
  const inv = useInvalidate();
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newChart,setNewChart]=useState(false);
  const [ranking,setRanking]=useState<Widget | "new" | null>(null);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");

  if (error) return <div className="notice error">{(error as Error).message}</div>;
  if (isLoading || !d)
    return (
      <div className="stack">
        <Skel h={34} w={260} />
        <Skel h={120} />
        <div className="grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="w-sm">
              <Skel h={130} />
            </div>
          ))}
        </div>
      </div>
    );

  const p = d.summary.project;
  const t24 = d.summary.tasks24h;
  const openAlerts = d.summary.openAlerts;

  return (
    <div>
      <div className="page-head project-head">
        <LiveIndicator key={p.id} id={p.id} scope="project" range={range}/>
        <div style={{ minWidth: 0 }}>
          <Link to="/" className="eyebrow" style={{ textDecoration: "none" }}>
            <ArrowLeft size={12} /> 总控台
          </Link>
          <div className="row project-name" style={{ gap: 12 }}>
            <Lamp status={d.summary.status} lg />
            <h1>{p.name}</h1>
            <StatusPill status={d.summary.status} />
          </div>
          <div className="row wrap project-description" style={{ gap: 8, marginTop: 8 }}>
            {p.description && <span className="text2">{p.description}</span>}
            {p.tags?.map((t) => (
              <span key={t} className="chip">
                {t}
              </span>
            ))}
          </div>
        </div>
        <div className="row">
          <button className="btn primary" aria-label="项目 Agent" onClick={() => setTab("agent")}>
            <Bot size={15} /> 项目 Agent
          </button>
          <div style={{ position: "relative" }}>
            <button className="btn icon" onClick={() => setMenu(!menu)} aria-label="更多">
              <MoreHorizontal size={16} />
            </button>
            {menu && (
              <div className="panel" style={{ position: "absolute", right: 0, top: 40, zIndex: 20, padding: 4, minWidth: 160, boxShadow: "0 16px 40px rgba(0,0,0,.5)" }} onMouseLeave={() => setMenu(false)}>
                <button className="btn ghost sm" style={{ width: "100%", justifyContent: "flex-start" }} onClick={()=>{setMenu(false);setNewChart(true)}}>
                  <LayoutGrid size={13}/> 添加图表组件
                </button>
                <button className="btn ghost sm" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setMenu(false);setRanking("new")}}>
                  <LayoutGrid size={13}/> 添加排行列表
                </button>
                <button className="btn ghost sm" style={{ width: "100%", justifyContent: "flex-start" }} onClick={() => (setMenu(false), setName(p.name), setDesc(p.description), setRenaming(true))}>
                  <Pencil size={13} /> 编辑名称
                </button>
                <button
                  className="btn ghost sm danger"
                  style={{ width: "100%", justifyContent: "flex-start" }}
                  onClick={async () => {
                    setMenu(false);
                    if (!confirm(`删除项目「${p.name}」及其采集器、面板和指标？共享资源会保留。`)) return;
                    await del(`/api/projects/${p.id}`).catch((e) => toast(e.message, "error"));
                    inv("overview");
                    nav("/");
                  }}
                >
                  <Trash2 size={13} /> 删除项目
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="project-tabs">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          items={[
            { id: "board", label: "面板", count: d.board.length },
            { id: "resources", label: "链路与资源", count: d.summary.resources.length },
            { id: "collectors", label: "采集器", count: d.collectors.length },
            { id: "tasks", label: "业务任务", count: t24.total },
            { id: "alerts", label: "告警", count: openAlerts },
            { id: "memory", label: "记忆与规则" },
            { id: "agent", label: "Agent" },
          ]}
        />
        {tab === "board" && (
          <label className="board-range" title="切换项目监控的时间范围">
            {isPlaceholderData ? <Loader2 className="spin" size={14}/> : <Clock3 size={14}/>}
            <select aria-label="监控时间范围" value={range} onChange={event => {
              const next = new URLSearchParams(params);
              if (event.target.value === "24h") next.delete("range");
              else next.set("range", event.target.value);
              setParams(next, { replace: true });
            }}>
              {Object.entries(boardRanges).map(([key, label]) => <option key={key} value={key}>近 {label}</option>)}
            </select>
            <ChevronDown size={13}/>
          </label>
        )}
      </div>

      {tab === "board" && <Board key={p.id} d={d} onTab={setTab} editRanking={setRanking} />}
      {newChart && <WidgetStudio projectId={p.id} close={()=>setNewChart(false)}/>}
      {ranking && <RankingEditor d={d} w={ranking==="new" ? undefined : ranking} close={()=>setRanking(null)}/>}
      {tab === "resources" && <Resources d={d} />}
      {tab === "collectors" && <SourceEditor projectId={p.id}/>}
      {tab === "collectors" &&
        (d.collectors.length === 0 ? (
          <Empty title="还没有采集器" action={<button className="btn primary" onClick={() => setTab("agent")}><Bot size={15} /> 让 Agent 配置</button>}>
            采集器周期运行（默认每 5 分钟）：HTTP 探测、服务器健康、Docker 容器、调用已登录 CLI 的命令，或者等待业务系统推送。
          </Empty>
        ) : (
          <div className="panel">
            {d.collectors.map((c) => (
              <CollectorRow key={c.id} c={c} />
            ))}
          </div>
        ))}
      {tab === "tasks" && <Tasks d={d} />}
      {tab === "alerts" && <Alerts d={d} />}
      {tab === "memory" && <Memory d={d} onAgent={() => setTab("agent")} />}
      {tab === "agent" && (
        <div className="panel agent-embed">
          <AgentChat key={p.id} projectId={p.id} projectName={p.name} compactHead />
        </div>
      )}

      {renaming && (
        <Modal
          title="编辑项目"
          onClose={() => setRenaming(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setRenaming(false)}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  await patch(`/api/projects/${p.id}`, { name, description: desc }).catch((e) => toast(e.message, "error"));
                  setRenaming(false);
                  inv("project", "overview");
                }}
              >
                保存
              </button>
            </>
          }
        >
          <div className="stack">
            <Field label="项目名">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="说明">
              <input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
