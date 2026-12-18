import { TaskSkeleton } from "./Skeletons";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Activity, Ban, CircleCheck, CircleX, CodeXml, Copy, Hourglass, Layers, Search, X } from "lucide-react";
import { useTasks } from "../lib/queries";
import { fmtNum, relTime } from "../lib/format";
import { boardTasks, elapsed, durationText, taskProgress, taskStates, type TaskFilter, type TaskSort } from "../lib/taskBoard";
import { taskPreview } from "../lib/taskPreview";
import type { ProjectDetail, Task } from "../lib/types";
import { Empty, Modal, toast, Lamp } from "./ui";
import "./task-board.css";

const states = {
  running:   { label: "运行中", icon: Activity, light: "running", fallback: "任务执行中" },
  queued:    { label: "排队中", icon: Hourglass, light: "warn", fallback: "等待执行" },
  success:   { label: "已完成", icon: CircleCheck, light: "ok", fallback: "任务已完成" },
  failed:    { label: "失败", icon: CircleX, light: "down", fallback: "未上报错误信息" },
  cancelled: { label: "已取消", icon: Ban, light: "unknown", fallback: "任务已取消" },
};
const taskName = (t: Task) => t.name || t.externalId || t.id;
function taskMessage(t: Task) {
  if (t.message?.trim()) return t.message.trim();
  if (t.status !== "failed" && t.startedAt && t.startedAt !== t.finishedAt && t.status !== "queued") {
    return "开始于 " + timestamp(t.startedAt);
  }
  return states[t.status]?.fallback || "未上报任务信息";
}
const emptyTasks: Task[] = [];

function timestamp(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Date(value).toLocaleString("zh-CN", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
}

async function copy(value: string, message: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast(message);
  } catch {
    toast("无法访问剪贴板，请检查浏览器权限", "error");
  }
}

function ReportHelp({d, close}: {d: ProjectDetail; close: () => void}) {
  const token = d.summary.project.ingestToken;
  const command = (key: string) => [
    `curl -X POST "${d.ingestUrl}/tasks"`,
    `  -H "Authorization: Bearer ${key}"`,
    '  -H "Content-Type: application/json"',
    `  -d '{"externalId":"run-001","name":"日报生成","group":"skill","status":"running","progress":40,"message":"正在整理数据"}'`,
  ].join(" \\\n");
  return <Modal title="任务上报接口" wide onClose={close}>
    <div className="stack task-report">
      <div>在排队、开始、进度变化和结束时上报。同一任务沿用相同的 <code>externalId</code>，卡片会自动更新。</div>
      <div className="code-block">{command("$PILOTHOUSE_INGEST_TOKEN")}</div>
      <div className="muted">状态支持 queued、running、success、failed 和 cancelled。进度用 0–100 的数值，消息填在 message。上报 running 时可传入 startedAt，结束时可传入 finishedAt。</div>
      <div className="row wrap">
        <button className="btn" disabled={!token} onClick={()=>token && copy(token,"已复制上报密钥，请勿发送到对话中")}><Copy size={14}/>复制上报密钥</button>
        <button className="btn" disabled={!token} onClick={()=>token && copy(command(token).replace(/\\\n\s+/g,""),"已复制含密钥的命令，请勿发送到对话中")}><Copy size={14}/>复制完整命令（含密钥）</button>
      </div>
    </div>
  </Modal>;
}

function Status({status}: {status: Task["status"]}) {
  const {label, light} = states[status] ?? {label: status, light: "unknown"};
  return <span className={"task-status pill " + light}><Lamp status={light}/>{label}</span>;
}

function Progress({task, now}: {task: Task; now: number}) {
  const pct = taskProgress(task);
  const time = elapsed(task, now);
  return <span className="task-progress">
    <span className="task-between">
      <span>{task.status === "queued" ? "等待开始" : time == null ? "耗时未记录" :
        <>{task.status === "running" ? "已运行" : "耗时"} <b>{durationText(time)}</b></>}</span>
      <span>进度 <b>{pct == null ? "—" : fmtNum(pct) + "%"}</b></span>
    </span>
    {task.status === "running" && pct != null &&
      <span className="task-track" role="progressbar" aria-label="任务进度" aria-valuenow={pct}>
        <span style={{width:pct+"%"}}/>
      </span>}
  </span>;
}

function TaskCard({task, open, now}: {task: Task; open: () => void; now: number}) {
  return <button type="button" className="panel task-card" data-status={task.status}
    onClick={open} aria-haspopup="dialog">
    <span className="task-between">
      <strong className="task-name" title={taskName(task)}>{taskName(task)}</strong>
      <Status status={task.status}/>
    </span>
    <span className="task-message">{taskMessage(task)}</span>
    <Progress task={task} now={now}/>
    <span className="task-footer">
      {task.group && <span className="task-group" title={task.group}>{task.group}</span>}
      <span className="task-key" title={task.externalId||task.id}>{task.externalId||task.id}</span>
      <time dateTime={task.updatedAt} title={timestamp(task.updatedAt)}>{relTime(task.updatedAt)}更新</time>
    </span>
  </button>;
}

function TaskDetails({task, now, close}: {task: Task; now: number; close: () => void}) {
  const knownStart = task.status !== "queued" && (task.status === "running" || task.startedAt !== task.finishedAt);
  return <Modal title="任务详情" onClose={close}>
    <div className="task-detail" data-status={task.status}>
      <div className="task-between"><strong>{taskName(task)}</strong><Status status={task.status}/></div>
      <Progress task={task} now={now}/>
      <p>{taskMessage(task)}</p>
      <dl>
        <dt>任务分组</dt><dd>{task.group || "未分组"}</dd>
        <dt>{task.externalId ? "外部 ID" : "任务 ID"}</dt>
        <dd className="task-identifier"><span>{task.externalId || task.id}</span>
          <button className="btn ghost sm icon" aria-label="复制任务 ID" onClick={()=>copy(task.externalId || task.id,"已复制任务 ID")}><Copy size={13}/></button>
        </dd>
        <dt>开始时间</dt><dd>{knownStart ? timestamp(task.startedAt) : "—"}</dd>
        <dt>最近上报</dt><dd>{timestamp(task.updatedAt)}</dd>
        <dt>结束时间</dt><dd>{task.status === "running" || task.status === "queued" ? "—" : timestamp(task.finishedAt)}</dd>
      </dl>
    </div>
  </Modal>;
}

function TaskSummary({counts, status, select}: {
  counts: Record<TaskFilter,number>; status: TaskFilter; select?: (value: TaskFilter) => void;
}) {
  return <div className="panel task-summary" role="group" aria-label="按任务状态筛选">
    {(["all",...taskStates] as const).map(key => {
      const Icon = key === "all" ? Layers : states[key].icon;
      return <button type="button" key={key} data-status={key} disabled={!select} aria-pressed={status===key}
        onClick={()=>select?.(key===status ? "all" : key)}>
        <span><Icon size={14} aria-hidden/>{key==="all" ? "全部任务" : states[key].label}</span>
        <strong>{counts[key]}</strong>
      </button>;
    })}
  </div>;
}

export function TaskList({tasks,actions,empty}: {tasks: Task[]; actions?: ReactNode; empty: ReactNode}) {
  const [status, setStatus]=useState<TaskFilter>("all");
  const [group,setGroup]=useState("");
  const [days,setDays]=useState(0);
  const [query,setQuery]=useState("");
  const [sort,setSort]=useState<TaskSort>("active");
  const [selected,setSelected]=useState("");
  const [now,setNow]=useState(Date.now);
  const [limit,setLimit]=useState(20);
  const running=tasks.some(t=>t.status==="running");
  useEffect(()=>{
    const tick=()=>setNow(Date.now());
    const timer=window.setInterval(tick,running ? 1000 : 30000);
    return ()=>window.clearInterval(timer);
  },[running]);
  const groups=useMemo(()=>Array.from(new Set(tasks.map(t=>t.group).filter(Boolean))),[tasks]);
  const timeSlice = Math.floor(now / (sort==="duration" ? 1000 : 30000));
  const {rows,counts}=useMemo(()=>boardTasks(tasks,Date.now(),days,group,query,sort),[tasks,timeSlice,days,group,query,sort]);
  const results=rows.filter(t=>status==="all" || t.status===status);
  const detail=tasks.find(t=>t.id===selected);
  const reset=()=>{setStatus("all");setGroup("");setDays(0);setQuery("")};
  return <>
    <TaskSummary counts={counts} status={status} select={tasks.length ? setStatus : undefined}/>
    {!tasks.length ? empty : <>
    <div className="project-filters task-tools">
      <label className="project-search">
        <Search size={15}/>
        <input type="search" aria-label="搜索任务" placeholder="搜索任务、ID 或消息" value={query} onChange={e=>setQuery(e.target.value)}/>
      </label>
      {(groups.length>1 || group) && <select className="select" value={group} onChange={e=>setGroup(e.target.value)} aria-label="按分组筛选">
        <option value="">全部分组</option>
        {groups.map(g=><option key={g}>{g}</option>)}
      </select>}
      <select className="select" value={days} onChange={e=>setDays(Number(e.target.value))} aria-label="按更新时间筛选">
        <option value={0}>全部时间</option><option value={1}>近 24 小时</option><option value={7}>近 7 天</option><option value={30}>近 30 天</option>
      </select>
      <select className="select" value={sort} onChange={e=>setSort(e.target.value as TaskSort)} aria-label="任务排序">
        <option value="active">进行中优先</option><option value="recent">最近更新</option><option value="duration">耗时最长</option>
      </select>
      {actions}
    </div>
    {results.length ? <div className="task-grid">
      {results.slice(0,limit).map(task=><TaskCard key={task.id} task={task} open={()=>setSelected(task.id)} now={now}/>)}
    </div> : <div className="panel"><Empty title="没有符合条件的任务" action={<button className="btn" onClick={reset}>清除筛选</button>}/></div>}
    {results.length>limit && <button className="btn task-more" onClick={()=>setLimit(n=>n+20)}>加载更多（还有 {results.length-limit} 条）</button>}
    {detail && createPortal(<TaskDetails task={detail} now={now} close={()=>setSelected("")}/>,document.body)}
    </>}
  </>;
}

export function TaskBoard({d}: {d:ProjectDetail}) {
  const {data=emptyTasks,isLoading,error,refetch}=useTasks(d.summary.project.id);
  const [report,setReport]=useState(false);
  const [preview,setPreview]=useState<Task[]>([]);
  const sample=import.meta.env.DEV && !data.length && preview.length>0;
  const tasks=sample ? preview : data;
  const actions = <div className="row task-actions">
    {sample && <button className="btn sm ghost" onClick={()=>setPreview([])}>示例数据 <X size={13}/></button>}
    <button className="btn sm" onClick={()=>setReport(true)}><CodeXml size={14}/>上报接口</button>
  </div>;
  return <section className="task-board" aria-label="业务任务看板">
    {error && <div className="notice error" role="alert">读取任务失败，{error.message} <button className="btn sm" onClick={()=>refetch()}>重试</button></div>}
    {isLoading ? <TaskSkeleton/> : (!error || !!data.length) && <TaskList key={sample?"sample":"real"} tasks={tasks} actions={actions}
      empty={<div className="panel">
        <Empty icon={<Layers size={28}/>} title="还没有业务任务" action={<div className="row wrap" style={{justifyContent:"center"}}>
          {import.meta.env.DEV && <button className="btn" onClick={()=>setPreview(taskPreview(Date.now()))}>预览示例卡片</button>}
          <button className="btn primary" onClick={()=>setReport(true)}>接入任务上报</button>
        </div>}>首次上报后，这里会自动显示任务状态、执行进度和耗时。</Empty>
      </div>}/>}
    {data.length>=200 && <small className="muted">当前展示最近更新的 200 条任务</small>}
    {report && createPortal(<ReportHelp d={d} close={()=>setReport(false)}/>,document.body)}
  </section>;
}
