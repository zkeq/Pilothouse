import { WidgetSkeleton } from "./Skeletons";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { MoreHorizontal, Pin, PinOff, Trash2, Maximize2, ExternalLink, Pencil } from "lucide-react";
import { WidgetStudio } from "./WidgetStudio";
import { Ranking } from "./Ranking";
import type { Widget, Task, Alert } from "../lib/types";
import { boardRanges, boardRange } from "../lib/boardRange";
import { cx, fmtNum, relTime, statusLabel, usageCurveLabel } from "../lib/format";
import { Gauge, HourBars, Sparkline, TimeChart, TASK_COLORS } from "./charts";
import { Lamp, StatusIcon, StatusPill } from "./ui";
import { Markdown } from "./Markdown";
import { Topology } from "./Topology";

const CustomWidget = lazy(() => import("./CustomWidget"));

function thresholdColor(v: number | undefined, c: Record<string, any>) {
  if (v === undefined) return undefined;
  if (c.critAbove !== undefined && v > c.critAbove) return "var(--down)";
  if (c.critBelow !== undefined && v < c.critBelow) return "var(--down)";
  if (c.warnAbove !== undefined && v > c.warnAbove) return "var(--warn)";
  if (c.warnBelow !== undefined && v < c.warnBelow) return "var(--warn)";
  return undefined;
}

export function Delta({ value, previous, invert }: { value?: number; previous?: number; invert?: boolean }) {
  if (value === undefined || previous === undefined || previous === 0) return null;
  const pct = ((value - previous) / Math.abs(previous)) * 100;
  if (!Number.isFinite(pct)) return null;
  const up = pct > 0.5;
  const dn = pct < -0.5;
  const good = invert ? dn : up;
  const bad = invert ? up : dn;
  return (
    <span className={cx("delta", good ? "up" : bad ? "dn" : "flat")} title="与上一周期相比">
      {up ? "▲" : dn ? "▼" : "■"} {Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}%
    </span>
  );
}

function taskSummary(d: any) {
  const c = d.counts ?? {};
  const done = (c.success ?? 0) + (c.failed ?? 0) + (c.cancelled ?? 0);
  const total = Math.max(c.total ?? 0, d.expected ?? 0);
  return { c, done, total, pct: total ? ((c.success ?? 0) / total) * 100 : 0 };
}

export function WidgetBody({ w, compact }: { w: Widget; compact?: boolean }) {
  const c = w.config ?? {};
  const d = w.data ?? {};
  if (c.view?.code) return <Suspense fallback={<WidgetSkeleton height={c.view.height}/>}>
    <CustomWidget code={c.view.code} data={d} title={w.title} unit={c.unit} height={c.view.height}/>
  </Suspense>;
  switch (w.type) {
    case "stat": {
      const color = thresholdColor(d.value, c);
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, justifyContent: "space-between" }}>
          <div>
            <div className="stat-value" style={{ color }}>
              {fmtNum(d.value, c.decimals)}
              {c.unit && <small>{c.unit}</small>}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 4, fontSize: 12 }}>
              <Delta value={d.value} previous={d.previous} invert={c.invert} />
              <span className="muted">{c.hint ?? (c.agg && c.agg !== "last" ? `近 ${boardRanges[boardRange(d.range ?? c.range)]}` : d.at ? relTime(d.at) : "")}</span>
            </div>
          </div>
          {d.expected > d.available && <small className="muted">已采集 {d.available}/{d.expected} 个来源</small>}
          {c.sparkline !== false && d.spark && <Sparkline points={d.spark} height={compact ? 28 : 38} />}
        </div>
      );
    }
    case "gauge":
      return <Gauge value={d.value} max={c.max ?? 100} unit={c.unit ?? "%"} warn={c.warn ?? 80} crit={c.crit ?? 90} label={c.label} />;
    case "ranking":
      return <Ranking w={w} compact={compact}/>;
    case "chart": {
      const series=(d.series??[]).map((line:{metric?:string;color?:string;label:string;points:{v:number;t:number}[]},index:number)=>{
        const name=line.metric || "";
        const colors=/mem_|memory/.test(name) ? [2,7,4,8] : /cpu_/.test(name) ? [1,6,3,5] : /disk_/.test(name) ? [3,6,4,1] : [];
        return {...line,color:line.color ?? (colors.length ? "var(--s"+colors[index%colors.length]+")" : undefined)};
      });
      const first=d.series?.[0];
      const featured=c.featured && !compact;
      return <>
        {d.usageCurve && <small className="curve-mode">{usageCurveLabel(d.usageCurve,d.usageBucketMinutes)}</small>}
        {featured && first?.latest!=null && <div className="arch-series">
          <span>当前</span><strong>{fmtNum(first.latest,c.decimals)} {c.unit}</strong>
          {first.peak!=null && <span>近 {boardRanges[boardRange(d.range ?? c.range)]} 采样峰值 {fmtNum(first.peak,c.decimals)} {c.unit}</span>}
        </div>}
        <TimeChart series={series} bucketMinutes={d.usageBucketMinutes} kind={c.kind ?? "area"} unit={c.unit} decimals={c.decimals} from={d.from} to={d.to} height={compact ? 120 : (c.view?.height ?? c.height ?? 190)} />
      </>;
    }
    case "status": {
      const items: any[] = d.items ?? [];
      if (!items.length) return <div className="muted" style={{ fontSize: 12.5 }}>还没有采集器</div>;
      return (
        <div className="status-list">
          {items.map((it) => (
            <div className="status-item" key={it.id}>
              <StatusIcon status={it.status} />
              <div style={{ minWidth: 0 }}>
                <div>{it.label}</div>
                <div className="msg" title={it.message}>
                  {it.message || "等待首次采集"}
                </div>
              </div>
              <span className="muted mono" style={{ fontSize: 11 }}>
                {relTime(it.lastRun)}
              </span>
            </div>
          ))}
        </div>
      );
    }
    case "progress": {
      if (c.metric) {
        const pct = d.max ? (d.value ?? 0) / d.max : 0;
        return (
          <div className="stack" style={{ gap: 8 }}>
            <div className="stat-value">
              {fmtNum(d.value)}
              <small>/ {fmtNum(d.max)}</small>
            </div>
            <div className="bar">
              <span style={{ width: `${pct * 100}%`, background: "var(--s1)" }} />
            </div>
          </div>
        );
      }
      const { c: counts, done, total, pct } = taskSummary(d);
      return (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row" style={{ alignItems: "baseline", gap: 10 }}>
            <div className="stat-value">
              {counts.success ?? 0}
              <small>/ {total} 成功</small>
            </div>
            {(counts.failed ?? 0) > 0 && <span className="pill down">{counts.failed} 失败</span>}
          </div>
          <div className="bar" aria-label={`完成 ${done}/${total}`}>
            {["success", "failed", "running", "queued"].map((k) =>
              counts[k] ? <span key={k} style={{ width: `${(counts[k] / Math.max(total, 1)) * 100}%`, background: TASK_COLORS[k] }} /> : null,
            )}
          </div>
          {!compact && d.hourly && <HourBars hourly={d.hourly} />}
          <div className="row muted" style={{ fontSize: 12, gap: 12 }}>
            <span>完成率 {pct.toFixed(0)}%</span>
            {(counts.running ?? 0) > 0 && <span>{counts.running} 运行中</span>}
            {(counts.queued ?? 0) > 0 && <span>{counts.queued} 排队</span>}
          </div>
        </div>
      );
    }
    case "tasks": {
      const tasks: Task[] = d.tasks ?? [];
      if (!tasks.length) return <div className="muted" style={{ fontSize: 12.5 }}>还没有任务上报</div>;
      return (
        <div>
          {tasks.map((t) => (
            <div className="task-row" key={t.id}>
              <StatusIcon status={t.status === "running" ? "unknown" : t.status} />
              <div style={{ minWidth: 0 }}>
                <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.name || t.externalId}</div>
                {(t.message || t.status === "running") && (
                  <div className="muted" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {t.status === "running" ? `${t.progress.toFixed(0)}% · ` : ""}
                    {t.message}
                  </div>
                )}
              </div>
              <span className="row" style={{ gap: 8 }}>
                <span className={cx("pill", t.status === "success" ? "ok" : t.status === "failed" ? "down" : t.status === "running" ? "accent" : "")}>{statusLabel[t.status]}</span>
                <span className="muted mono hide-sm" style={{ fontSize: 11, width: 64, textAlign: "right" }}>
                  {relTime(t.updatedAt)}
                </span>
              </span>
            </div>
          ))}
        </div>
      );
    }
    case "table": {
      const rows: any[] = Array.isArray(d.rows) ? d.rows : [];
      if (!rows.length) return <div className="muted" style={{ fontSize: 12.5 }}>暂无数据</div>;
      const cols: { key: string; label: string }[] = c.columns ?? Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }));
      return (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                {cols.map((col) => (
                  <th key={col.key}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 50).map((r, i) => (
                <tr key={i}>
                  {cols.map((col) => (
                    <td key={col.key} className={typeof r[col.key] === "number" ? "mono tnum" : ""}>
                      {typeof r[col.key] === "number" ? fmtNum(r[col.key]) : String(r[col.key] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "alerts": {
      const list: Alert[] = d.alerts ?? [];
      if (!list.length) return <div className="muted" style={{ fontSize: 12.5 }}>没有告警</div>;
      return (
        <div>
          {list.map((a) => (
            <div className="task-row" key={a.id}>
              <StatusIcon status={a.status === "resolved" ? "ok" : a.severity === "critical" ? "down" : "warn"} />
              <div style={{ minWidth: 0 }}>
                <div>{a.title}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {a.message}
                </div>
              </div>
              <span className="muted mono" style={{ fontSize: 11 }}>
                {relTime(a.updatedAt)}
              </span>
            </div>
          ))}
        </div>
      );
    }
    case "markdown":
      return (
        <div className="msg-assistant" style={{ fontSize: 13 }}>
          <Markdown text={c.text ?? ""} />
        </div>
      );
    case "resources":
      return <Topology projectId={w.projectId} />;
    case "custom":
      return (
        <Suspense fallback={<WidgetSkeleton height={c.view?.height ?? c.height}/>}>
          <CustomWidget code={c.code ?? ""} data={d} unit={c.unit} title={w.title} height={c.view?.height ?? c.height} />
        </Suspense>
      );
  }
  return <div className="muted">未知组件类型 {w.type}</div>;
}

export function viewStyle(w?: Widget) {
  const v=w?.config?.view;
  return { "--cols":v?.columns, "--remaining":v?.columns>9 ? 12 : undefined, "--mobile-span":v?.mobileColumns, "--widget-height":v?.height ? v.height+"px" : undefined } as React.CSSProperties;
}

export function WidgetCard({ w, onPin, onDelete, onResize, onEdit }: { w: Widget; onPin?: () => void; onDelete?: () => void; onResize?: () => void; onEdit?: () => void }) {
  const [menu, setMenu] = useState(false);
  const [editing,setEditing]=useState(false);
  const view=w.config?.view;
  return (
    <div data-kind={w.type} style={viewStyle(w)} className={cx("panel widget",view?.columns&&"view-cols",view?.mobileColumns&&"view-mobile",view?.height&&"view-height",menu&&"menu-open", `w-${w.size || "md"}`)}>
      <div className="panel-head">
        <div className="panel-title">
          {w.pinned && <Pin size={12} color="var(--accent)" aria-label="已置顶到首页" />}
          <span className="t">{w.title}</span>
        </div>
        {w.id && (
          <div className="widget-menu" style={{ position: "relative" }}>
            <button className="btn ghost sm icon" onClick={() => setMenu(!menu)} aria-label="组件菜单">
              <MoreHorizontal size={15} />
            </button>
            {menu && (
              <div
                className="panel"
                style={{ position: "absolute", right: 0, top: 30, zIndex: 10, padding: 4, minWidth: 150, boxShadow: "0 12px 30px rgba(0,0,0,.45)" }}
                onMouseLeave={() => setMenu(false)}
              >
                <button className="btn ghost sm" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setMenu(false);setEditing(true)}}>
                  <Pencil size={13}/> 自定义组件
                </button>
                {onEdit && <button className="btn ghost sm" style={{width:"100%",justifyContent:"flex-start"}} onClick={()=>{setMenu(false);onEdit()}}>
                  <Pencil size={13}/> 编辑排行列表
                </button>}
                {onPin && (
                  <button className="btn ghost sm" style={{ width: "100%", justifyContent: "flex-start" }} onClick={() => (setMenu(false), onPin())}>
                    {w.pinned ? <PinOff size={13} /> : <Pin size={13} />} {w.pinned ? "取消首页置顶" : "置顶到首页"}
                  </button>
                )}
                {onResize && !view?.columns && (
                  <button className="btn ghost sm" style={{ width: "100%", justifyContent: "flex-start" }} onClick={() => (setMenu(false), onResize())}>
                    <Maximize2 size={13} /> 切换宽度
                  </button>
                )}
                {onDelete && (
                  <button className="btn ghost sm danger" style={{ width: "100%", justifyContent: "flex-start" }} onClick={() => (setMenu(false), onDelete())}>
                    <Trash2 size={13} /> 删除组件
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="panel-body">
        <WidgetBody w={w} />
        {editing&&<WidgetStudio w={w} projectId={w.projectId} close={()=>setEditing(false)}/>}
      </div>
    </div>
  );
}

/** Compact rendering of a pinned widget inside a home-page project lane. */
export function MiniMetric({ w, to, color }: { w: Widget; to: string; color?: string }) {
  const c = w.config ?? {};
  const d = w.data ?? {};
  if (c.view?.miniCode) return <div className="mini">
    <Link to={to} className="mini-label">{w.title}</Link>
    <div style={{maxHeight:110,overflow:"auto"}}>
      <Suspense fallback={<WidgetSkeleton height={72}/>}>
        <CustomWidget code={c.view.miniCode} data={d} title={w.title} unit={c.unit} height={72}/>
      </Suspense>
    </div>
  </div>;
  let value: ReactNode = "—";
  let foot: ReactNode = null;
  let spark = d.spark as any;
  if (w.type === "stat") {
    value = (
      <>
        <span style={{ color: thresholdColor(d.value, c) }}>{fmtNum(d.value, c.decimals)}</span>
        {c.unit && <small>{c.unit}</small>}
      </>
    );
    foot = <Delta value={d.value} previous={d.previous} invert={c.invert} />;
  } else if (w.type === "gauge") {
    const v = d.value;
    const color = v >= (c.crit ?? 90) ? "var(--down)" : v >= (c.warn ?? 80) ? "var(--warn)" : undefined;
    value = (
      <>
        <span style={{ color }}>{fmtNum(v)}</span>
        <small>{c.unit ?? "%"}</small>
      </>
    );
    foot = (
      <div className="bar" style={{ width: 120 }}>
        <span style={{ width: `${Math.min(100, ((v ?? 0) / (c.max ?? 100)) * 100)}%`, background: color ?? "var(--ok)" }} />
      </div>
    );
  } else if (w.type === "progress") {
    const { c: counts, total } = taskSummary(d);
    value = (
      <>
        {counts.success ?? 0}
        <small>/ {total}</small>
      </>
    );
    foot = (
      <span className="row" style={{ gap: 6, fontSize: 11.5 }}>
        {(counts.failed ?? 0) > 0 ? <span style={{ color: "var(--down)" }}>{counts.failed} 失败</span> : <span className="muted">无失败</span>}
        {(counts.running ?? 0) > 0 && <span className="muted">· {counts.running} 运行中</span>}
      </span>
    );
  } else if (w.type === "ranking") {
    const first=d.rows?.[0];
    value=<>{fmtNum(d.total,c.decimals)}<small>{c.unit}</small></>;
    foot=<span className="muted" style={{fontSize:12}}>{first ? "第一名 · "+first.label : "暂无数据"}</span>;
  } else if (w.type === "chart") {
    const s = d.series?.[0];
    const lastPt = s?.points?.[s.points.length - 1];
    value = (
      <>
        {fmtNum(lastPt?.v, c.decimals)}
        {c.unit && <small>{c.unit}</small>}
      </>
    );
    spark = s?.points;
  } else if (w.type === "status") {
    const items: any[] = d.items ?? [];
    const ok = items.filter((i) => i.status === "ok").length;
    value = (
      <>
        {ok}
        <small>/ {items.length} 正常</small>
      </>
    );
    foot = (
      <span className="row" style={{ gap: 3 }}>
        {items.map((i) => (
          <Lamp key={i.id} status={i.status} />
        ))}
      </span>
    );
  }
  return (
    <Link to={to} className="mini">
      <div className="mini-label">{w.title}</div>
      <div className="mini-value">{value}</div>
      {spark?.length ? <Sparkline points={spark} height={29} color={color} /> : foot}
      {spark && spark.length > 1 && foot}
    </Link>
  );
}

export function WidgetExternal({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="btn ghost sm icon">
      <ExternalLink size={13} />
    </a>
  );
}

export { StatusPill };
