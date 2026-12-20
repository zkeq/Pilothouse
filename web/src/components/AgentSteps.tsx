import { memo, useRef, useLayoutEffect, useState } from "react";
import { Terminal, AlertTriangle, Check, ChevronDown, Container, Copy, Loader2, Wrench } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "./ui";
import type { ChatItem } from "../lib/types";
import { cx } from "../lib/format";

const TOOL_LABEL: Record<string, string> = {
  ph_delivery: "部署与工单",
  ph_docker_scan: "扫描本机 Docker",
  bash: "执行命令",
  read: "读取文件",
  write: "写入文件",
  edit: "编辑文件",
  grep: "搜索内容",
  find: "查找文件",
  ls: "列目录",
  web_search: "联网搜索",
  fetch: "抓取网页",
  task: "子任务",
  todo_write: "更新待办",
  ph_monitor_resource: "启用资源监控",
  ph_get_monitor_history: "查询资源历史与采集日志",
  ph_get_topology: "读取项目架构",
  ph_set_topology: "保存架构与流量图",
  ph_overview: "查看面板状态",
  ph_upsert_project: "创建/更新项目",
  ph_upsert_resource: "关联资源",
  ph_server_exec: "在服务器执行",
  ph_server_discover: "探查服务器",
  ph_upsert_collector: "配置采集器",
  ph_run_collector: "立即采集",
  ph_upsert_widget: "配置面板组件",
  ph_get_widget: "读取组件与源码",
  ph_preview_widget: "预览组件数据",
  ph_update_widget_view: "更新组件代码与布局",
  ph_query_metrics: "查询指标",
  ph_push_metrics: "写入指标",
  ph_upsert_alert_rule: "配置告警规则",
  ph_memory: "运维记忆",
  ph_tasks: "查看业务任务",
  ph_upsert_action: "定义运维动作",
  ph_run_action: "执行运维动作",
  ph_notify: "推送通知",
  ph_get_channel: "读取通知渠道",
  ph_upsert_channel: "维护通知渠道",
  ph_test_channel: "验证通知渠道",
  ph_delete: "删除对象",
};

function argSummary(name: string, args: any): string {
  if (!args || typeof args !== "object") return "";
  if (name === "ph_memory") {
    const action = ({ get: "读取", append: "追加", set: "更新", import: "导入" } as Record<string, string>)[args.op] || "";
    return action + (args.scope === "global" ? "全局记忆" : "项目记忆");
  }
  if (name === "ph_delivery") return args.ticket?.title || args.repo?.name || args.op;
  if (args.command) return String(args.command);
  if (name === "ph_upsert_widget") return `${args.title ?? ""} · ${args.type ?? ""}`;
  if (name === "ph_upsert_collector") return `${args.name ?? ""} · ${args.type ?? ""} · 每 ${args.interval_sec ?? 300}s`;
  if (name === "ph_upsert_resource") return `${args.kind ?? ""} · ${args.name ?? ""}`;
  if (name === "ph_upsert_project") return args.name ?? "";
  if (args.path) return String(args.path);
  if (args.pattern) return String(args.pattern);
  if (args.url) return String(args.url);
  return String(args.name || args.title || args.metric || args.project_id || (args.server_id === "local" ? "本机" : args.server_id) || "");
}


export async function copyText(value: string) {
  try {
    if (!navigator.clipboard) throw new Error();
    await navigator.clipboard.writeText(value);
  } catch {
    const el = document.createElement("textarea");
    el.value = value;
    el.style.cssText = "position:fixed;left:0;top:0;opacity:0";
    document.body.append(el);
    el.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* manual selection */ }
    el.remove();
    if (!ok) return toast("当前浏览器无法复制，请长按文字选择", "error");
  }
  toast("已复制");
}

export function CopyText({ value, label = "复制" }: { value: string; label?: string }) {
  return <button className="mini-action" onClick={() => copyText(value)} title={label} aria-label={label}><Copy size={14} /></button>;
}

export function groupSteps(items: ChatItem[]) {
  const blocks: (ChatItem | ChatItem[])[] = [];
  for (const item of items) {
    if (item.role !== "tool" || !item.tool) { blocks.push(item); continue; }
    const prev = blocks[blocks.length - 1];
    if (Array.isArray(prev)) prev.push(item);
    else blocks.push([item]);
  }
  return blocks;
}

type ContainerRow = { name: string; ports: string; image: string; state: string; status: string };
const bad = (c: ContainerRow) => /unhealthy|restarting|dead/i.test(c.state + " " + c.status);
function inventory(items: ChatItem[]): ContainerRow[] | null {
  for (const it of [...items].reverse()) {
    if (!["ph_server_discover", "ph_docker_scan"].includes(it.tool!.name)) continue;
    try {
      const data = JSON.parse(it.tool!.result || "");
      if (Array.isArray(data.containers) && data.containers.every((c:any) => typeof c?.name === "string" && typeof c.state === "string")) return data.containers;
    } catch { /* Old transcripts can contain truncated JSON. */ }
  }
  return null;
}

function DockerList({ rows }: { rows: ContainerRow[] }) {
  const [view, setView] = useState(0);
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const groups = [rows, rows.filter(c => c.state === "running"), rows.filter(bad), rows.filter(c => c.state === "exited")];
  const visible = groups[view].filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => Number(bad(b))-Number(bad(a)));
  return <section className="inventory">
    <header><Container size={18}/><strong>Docker 容器</strong><span className="grow"/><span>共 {rows.length} 个</span></header>
    <div className="inventory-filters">
      {["全部","运行","异常","退出"].map((title,i) => <button key={title} aria-pressed={view === i} onClick={()=>{setView(i);setAll(false)}}>{title} <b>{groups[i].length}</b></button>)}
    </div>
    {rows.length > 6 && <input aria-label="搜索容器" placeholder="搜索容器名" value={query} onChange={e=>setQuery(e.target.value)} />}
    {visible.slice(0,all ? undefined : 4).map(c => <details key={c.name}>
      <summary>
        <i className={bad(c) ? "danger" : c.state === "running" ? "good" : ""}/>
        <span>{c.name}</span>
        <small className={bad(c) ? "danger" : ""}>{bad(c) ? "异常" : c.state==="running" ? "运行中" : c.state==="exited" ? "已退出" : c.state}</small>
        <ChevronDown size={13}/>
      </summary>
      <div className="container-info"><div>状态　{c.status}</div><div>镜像　{c.image}</div><div>端口　{c.ports || "未映射"}</div></div>
    </details>)}
    {!visible.length && <div className="container-info">没有匹配的容器</div>}
    {visible.length>4 && <button className="inventory-more" onClick={()=>setAll(!all)}>{all ? "收起" : `再看 ${visible.length-4} 个容器`}</button>}
  </section>;
}

const Step = memo(function Step({ item, busy }: {item: ChatItem;busy: boolean}) {
  const t = item.tool!;
  const [open,setOpen]=useState(false);
  const cmd = t.name === "bash" || t.name === "ph_server_exec";
  const args = open && t.args && Object.keys(t.args).length > 0 ? (cmd && t.args.command && Object.keys(t.args).length===1 ? t.args.command : JSON.stringify(t.args,null,2)) : "";
  const failed = t.isError || t.status==="error";
  const pending = t.status==="running";
  const progress = useRef("");
  useLayoutEffect(() => {
    if (pending && t.result) progress.current = t.result.slice(-240);
  }, [pending, t.result]);
  const detail = pending ? t.result?.slice(-1400) : failed ? t.result?.slice(0,130) : progress.current && (t.result?.slice(-240) || progress.current);
  return <div className="agent-step">
    <button className="step-title" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {cmd ? <Terminal size={17}/> : <i className="trace-icon" aria-label={failed?"失败":pending?(busy?"运行中":"已中断"):"完成"}>{failed ? <AlertTriangle size={12} className="danger"/> : pending && busy ? <Loader2 size={14} className="spin"/> : pending ? <Wrench size={14}/> : <Check size={12} className="good"/>}</i>}
      <b className={pending && busy?"trace-live":""}>{t.name}</b>
      <span>{pending && !busy ? "已中断" : argSummary(t.name,t.args) || TOOL_LABEL[t.name]}</span>
      {cmd && <small className={failed?"danger":"muted"}>{failed?"失败":pending?(busy?"运行中":"已中断"):"完成"}</small>}
      <ChevronDown size={14}/>
    </button>
    {!open && (cmd || detail) && <pre className="live-tool">{cmd?(t.result?.trimEnd().split("\n").slice(-4).join("\n").slice(-800) || (pending && busy?"等待命令输出…":"无输出")):detail}</pre>}
    {open && <div className="step-details">
      {args && <><div>{cmd?"命令":"参数"}<CopyText value={args}/></div><pre>{args}</pre></>}
      {t.result && <><div>{failed?"失败原因":"输出"}<CopyText value={t.result}/></div><pre>{t.result}</pre></>}
    </div>}
  </div>;
});

function TicketHandoff({item}: {item: ChatItem}) {
  const t = item.tool;
  if (t?.name !== "ph_delivery" || t.isError || t.status !== "done" || !t.result) return null;
  try {
    const card = JSON.parse(t.result);
    if (!card.ticketId || !card.projectId || typeof card.prompt !== "string") return null;
    return <div className="agent-ticket">
      <Link to={`/projects/${encodeURIComponent(card.projectId)}/delivery?ticket=${encodeURIComponent(card.ticketId)}`}>
        <small className="muted">已生成故障工单 · 查看详情</small><strong>{card.title}</strong>
      </Link>
      <button className="btn sm primary" onClick={() => copyText(card.prompt)}><Copy size={14}/>复制给 Codex</button>
    </div>;
  } catch { return null; }
}

export const AgentSteps = memo(function AgentSteps({items,busy}: {items:ChatItem[];busy:boolean}) {
  const rows=inventory(items);
  return <div className="step-group">
    <div className="steps-list">{items.map(i => <Step key={i.id} item={i} busy={busy && i.tool?.status==="running"}/>)}</div>
    {rows && <DockerList rows={rows}/>}
    {items.map(i => <TicketHandoff key={i.id} item={i}/>)}
  </div>;
}, (a,b) => a.busy===b.busy && a.items.length===b.items.length && a.items.every((item,i)=>item===b.items[i]));
