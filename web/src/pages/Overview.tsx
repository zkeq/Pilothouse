import { OverviewSkeleton } from "../components/Skeletons";
import { useState } from "react";
import { Link } from "react-router-dom";
import { FolderKanban, Bell, ListChecks, Server, ArrowUpRight, Radio, Activity, TriangleAlert, CircleAlert, ChartSpline, ChevronDown, Terminal, CheckCheck, Boxes } from "lucide-react";
import { useOverview } from "../lib/queries";
import { relTime, statusLabel, usageCurveLabel } from "../lib/format";
import type { Overview as OverviewData } from "../lib/types";
import { Lamp } from "../components/ui";
import { WidgetCard, viewStyle } from "../components/Widget";
import { UsageTrend } from "../components/UsageTrend";
import { TimeChart, type ChartSeries } from "../components/charts";
import { Lane } from "./Projects";

function Trend({ data }: { data: OverviewData }) {
  const chart = data.board.find(w => w.type === "chart");
  const [hours, setHours] = useState(0);
  const end = chart?.data.to || Math.floor(Date.now() / 1000);
  const duration = (end - (chart?.data.from || end - 86400)) / 3600;
  const range = hours && hours < duration ? hours : duration;
  const start = end - range * 3600;
  const bucketMinutes = chart?.data.usageBucketMinutes;
  const bucketSeconds = (bucketMinutes ?? 0) * 60;
  const visibleStart = bucketSeconds ? start - start % bucketSeconds : start;
  const series: ChartSeries[] = chart
    ? (chart.data.series ?? []).map((s: ChartSeries) => ({ ...s, points: (s.points ?? []).filter(p => p.t >= visibleStart) }))
    : [{
      label: "近期动态",
      points: Array.from({length: 24}, (_,i) => {
        const t = start + (i + .5) * range * 150;
        return { t, v: data.activity.filter(a => {
          const at = Date.parse(a.at) / 1000;
          return at > t - range * 75 && at <= t + range * 75;
        }).length };
      }),
    }];
  return (
    <section className="panel trend">
      <div className="dash-title">
        <h2><ChartSpline />{chart?.title || "近期动态分布"}{chart?.data.usageCurve && <small className="curve-mode">{usageCurveLabel(chart.data.usageCurve,bucketMinutes)}</small>}</h2>
        <div className="period" aria-label="时间范围">
          {[1,6,24].filter(h => h < duration).concat(duration).map(h =>
            <button key={h} aria-pressed={range === h} onClick={() => setHours(h)}>
              {h < 1 ? Math.round(h * 60) + "m" : h > 24 && h % 24 === 0 ? h / 24 + " 天" : Number(h.toFixed(1)) + "h"}
            </button>)}
        </div>
      </div>
      {!chart && <small className="muted">按最近 {data.activity.length} 条动态统计</small>}
      <TimeChart series={series} kind={chart ? chart.config?.kind || "area" : "bar"} height={chart?.config.view?.height ?? 213}
        bucketMinutes={bucketMinutes} from={visibleStart} to={end} unit={chart ? chart.config?.unit : "条"} decimals={chart?.config?.decimals} />
    </section>
  );
}

function Health({ data }: { data: OverviewData }) {
  const [expanded, setExpanded] = useState(false);
  const k = data.kpi;
  const states = ["ok", "warn", "down", ...(k.projectStatus.unknown ? ["unknown"] : [])];
  const segments = data.projects.map(p => p.status);
  const steps = 60;
  return (
    <section className={expanded ? "panel health expanded" : "panel health"}>
      <button className="health-toggle" aria-label="项目概况" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {states.map(s => <span key={s}><Lamp status={s} />{statusLabel[s]} <b>{k.projectStatus[s] ?? 0}</b></span>)}
        <span className="health-more">{expanded ? "收起" : "概况"} <ChevronDown size={15} /></span>
      </button>
      <div className="dash-title">
        <h2><Boxes />项目概况</h2>
        <Link to="/health">系统健康总览 <ArrowUpRight /></Link>
      </div>
      <div className="health-meter">
        <div className="dial-face">
          <svg viewBox="0 0 120 120" aria-hidden>
            {Array.from({length:steps},(_,i) => (
              <line key={i} x1={60} x2={60} y1={5} y2={15} strokeWidth={2.9} strokeLinecap="round"
                transform={"rotate(" + i*360/steps + " 60 60)"}
                stroke={"var(--" + (segments[Math.floor(i*segments.length/steps)] || "line-2") + ")"} />
            ))}
          </svg>
          <div><strong>{k.projects}</strong><small>项目总数</small></div>
        </div>
        <div className="dial-key">
          {states.map(s => <div key={s}><Lamp status={s} />{statusLabel[s]}<b>{k.projectStatus[s] ?? 0}</b></div>)}
        </div>
      </div>
      <div className="health-facts">
        <Link to="/servers"><Server/>正常服务器<b>{k.serverStatus.ok || 0} / {k.servers}</b></Link>
        <Link to="/projects"><Radio/>采集器<b>{k.collectors.total || 0}</b></Link>
        <Link to="/projects"><ListChecks/>24h 任务成功<b>{k.tasks24h.success || 0} / {k.tasks24h.total || 0}</b></Link>
        <Link to="/alerts"><Bell/>未处理告警<b style={{color: k.openAlerts ? "var(--down)" : undefined}}>{k.openAlerts}</b></Link>
      </div>
      <Link className="health-mobile-link" to="/health"><Activity size={15}/>系统健康总览 <ArrowUpRight size={15}/></Link>
    </section>
  );
}

function Dashboard({ data }: { data: OverviewData }) {
  const [issuesFirst, setIssuesFirst] = useState(false);
  const chart = data.board.find(w => w.type === "chart");
  const customSeries = chart?.config.series?.some?.((s:{kind?:string})=>s?.kind);
  const extras = data.board.filter(w => w !== chart);
  const order = ["down", "warn", "unknown", "ok"];
  const rows = issuesFirst ? [...data.projects].sort((a,b) => order.indexOf(a.status) - order.indexOf(b.status)) : data.projects;
  const name = (id: string) => data.projects.find(p => p.project.id === id)?.project.name || "全局";
  return (
    <div className="dashboard">
      <div className={chart?.config.view?.columns?"monitor custom-span":"monitor"} style={viewStyle(chart)}>
        {chart && ((chart.data.breakdown && !customSeries) || chart.config.view?.code) ? <UsageTrend key={chart.id} chart={chart} projects={data.projects}/> : <Trend data={data} />}
        <Health data={data} />
      </div>
      <div className="lane-title">
        <h2>全部项目 <span className="mono">{String(rows.length).padStart(2,"0")}</span></h2>
        <div className="period">
          <button aria-pressed={!issuesFirst} onClick={() => setIssuesFirst(false)}>默认顺序</button>
          <button aria-pressed={issuesFirst} onClick={() => setIssuesFirst(true)}>异常优先</button>
        </div>
      </div>
      <div className="lanes">
        {rows.map((row,i) => <Lane key={row.project.id} row={row} i={i}/>)}
        {!rows.length && <Link className="panel dash-empty" to="/agent">还没有项目，打开 Agent 开始接入</Link>}
      </div>
      {!!extras.length && <div className="grid">{extras.map(w => <WidgetCard key={w.id} w={w}/>)}</div>}
      <div className="dash-lower">
        <section className="panel">
          <div className="dash-title"><h2><Activity />最近动态</h2></div>
          {!data.activity.length && <div className="dash-empty">暂无动态</div>}
          {data.activity.slice(0,6).map(a => {
            const Icon = a.kind === "task" ? CheckCheck : a.kind === "alert" ? Bell : a.kind === "action" ? Terminal : FolderKanban;
            return <Link to={a.projectId ? `/projects/${a.projectId}` : "/projects"} key={a.id} className="dash-item">
              <span className={`event-icon ${a.kind}`}><Icon size={15} /></span>
              <div className="grow" title={a.text}><span className="muted">{name(a.projectId)} · </span>{a.text}</div>
              <time>{relTime(a.at)}</time>
            </Link>;
          })}
        </section>
        <section className="panel">
          <div className="dash-title"><h2><Bell />近期告警</h2><Link to="/alerts">全部 <ArrowUpRight /></Link></div>
          {!data.alerts.length && <div className="dash-empty">暂无未恢复的告警</div>}
          {data.alerts.map(a => <Link className="dash-item incident" key={a.id} to="/alerts">
            {a.severity === "critical" ? <CircleAlert size={17} color="var(--down)"/> : <TriangleAlert size={17} color="var(--warn)"/>}
            <div className="grow" title={a.message}><strong>{a.title}</strong><small>{name(a.projectId)} · {a.severity === "critical" ? "严重" : a.severity === "warning" ? "警告" : "提示"}</small></div>
            <time>{relTime(a.createdAt)}</time>
          </Link>)}
        </section>
      </div>
    </div>
  );
}

export default function Overview() {
  const {data, error} = useOverview();
  return (
    <>
      {error ? <div className="notice error">{error.message}</div> : data ? <Dashboard data={data} /> : <OverviewSkeleton/>}
    </>
  );
}
