import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, ChartColumnStacked, ChartSpline, ChevronDown, ChevronRight, X } from "lucide-react";
import { SERIES, smoothPath, TimeChart } from "./charts";
import { WidgetBody } from "./Widget";
import { api } from "../lib/api";
import { boardRange, rangeHours, type BoardRange } from "../lib/boardRange";
import { relTime, usageCurveLabel } from "../lib/format";
import type { Overview, Point, Widget } from "../lib/types";
import { bucketLabels, groupUsage, projectTrends, sum, totalTrend, usageAmount, usageShare, type Breakdown, type UsageGroup } from "../lib/usageBreakdown";
import "./usage-trend.css";

const previewCount = 3;
const periods: BoardRange[] = ["1h", "6h", "24h", "7d", "30d"];
const byAmount = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);

export function UsageTrend({chart, projects}: {chart: Widget; projects: Overview["projects"]}) {
  const initial = boardRange(chart.config.range);
  const [range, setRange] = useState(initial);
  const query = useQuery({
    queryKey: ["overview", "usage", chart.id, range],
    queryFn: async ({signal}) => {
      const board = await api<Widget[]>("GET", "/api/boards/overview?range=" + range, undefined, signal);
      const result = board.find(w => w.id === chart.id)?.data;
      if (!result) throw new Error("无法获取该时间段的用量");
      return result;
    },
    enabled: range !== initial,
    refetchInterval: 60_000,
  });
  const chartData = range === initial ? chart.data : query.data;
  const data: Breakdown | undefined = chartData?.breakdown;
  const groups = useMemo(() => data ? groupUsage(data.sources,
    new Map(projects.map(({project}) => [project.id,project.name]))) : [], [data, projects]);
  const minutes = chartData?.usageBucketMinutes;
  const perProject = chart.config.usageLayout === "projects" && !chart.config.view?.code;
  const line = useMemo(() => data && !perProject ? totalTrend(chartData?.series ?? [],data,minutes) : [], [data,chartData,minutes,perProject]);
  const daily = chartData?.series?.some((s: {counter?: string}) => s.counter === "daily" || !s.counter);
  const lineLabel = minutes ? minutes + " 分钟合计" : chartData?.usageCurve !== "cumulative"
    ? "分时合计" : daily ? "当日累计" : "累计总量";
  const options = periods.includes(initial) ? periods : [...periods,initial].sort((a,b) => rangeHours(a)-rangeHours(b));

  return <section className="panel trend usage-trend">
    <div className="dash-title">
      <h2>{perProject ? <ChartSpline /> : <ChartColumnStacked />}{chart.title}
        {perProject && chartData?.usageCurve && <small className="curve-mode">{usageCurveLabel(chartData.usageCurve,minutes)}</small>}
      </h2>
      <div className="period" role="group" aria-label="用量时间范围">
        {options.map(p => <button key={p} aria-pressed={range === p} onClick={() => setRange(p)}>{p.replace("d", " 天")}</button>)}
      </div>
    </div>
    {chartData && chart.config.view?.code ? <div className="usage-view" style={{height:chart.config.view.height,overflow:"auto"}}><WidgetBody w={{...chart,data:chartData}}/></div>
      : perProject && chartData && groups.length ? <ProjectUsage chart={{...chart,data:chartData}} groups={groups} />
      : data && groups.length ? <StackedUsage key={range} line={line} lineLabel={lineLabel} height={chart.config.view?.height} data={data} groups={groups} unit={chart.config.unit ?? ""} />
      : <div className="usage-empty" role="status">{query.isError ? <>用量加载失败 <button onClick={() => query.refetch()}>重试</button></> : "正在加载用量…"}</div>}
  </section>;
}

function ProjectUsage({chart: {config, data}, groups}: {chart: Widget; groups: UsageGroup[]}) {
  const [focus, setFocus] = useState("");
  const unit = config.unit ?? "";
  const trends = useMemo(() => projectTrends(data.series ?? [], {from:data.from, to:data.to}, data.usageBucketMinutes), [data]);
  const palette = [...SERIES, "var(--stack-8)", "var(--stack-9)"];
  const colors = new Map(trends.map(({project, color}, i) =>
    [project, color ?? palette[i] ?? `hsl(${(i * 137.5) % 360} 65% 55%)`]));
  const ranked = groups.map(g => ({...g, color:colors.get(g.id) ?? g.color}));
  const names = new Map(ranked.map(g => [g.id, g.name]));
  const series = trends.map(s => ({...s, label:names.get(s.project) ?? s.project, color:colors.get(s.project)}));
  const single = series.find(s => s.project === focus);
  return <div className="project-usage" onKeyDown={e => {if (e.key === "Escape") setFocus("");}}>
    <div className="legend" role="group" aria-label="选择项目单独查看，再次选择恢复全部">
      {series.map(s => <button key={s.project} aria-pressed={single === s}
        title={single === s ? "显示全部项目" : "单独查看 " + s.label}
        onClick={() => setFocus(single === s ? "" : s.project)}>
        <i style={{background:s.color}} />{s.label}
      </button>)}
    </div>
    <TimeChart key={focus} series={single ? [single] : series} showLegend={false} asOf
      from={data.from} to={data.to} unit={unit} showAxisUnit decimals={config.decimals}
      formatValue={/^(B|KB|MB|GB|TB|PB)$/.test(unit) ? v => usageAmount(v, unit) : undefined}
      kind={config.kind === "line" ? "line" : "area"} height={config.view?.height ?? 213} bucketMinutes={data.usageBucketMinutes} />
    <div className="usage-caption">时段内新增用量{data.breakdown.updatedAt > 0 && <time>{relTime(data.breakdown.updatedAt)}更新</time>}</div>
    <UsageRanking ranked={ranked} selected={null} unit={unit} total={sum(groups.map(g => g.total))} />
  </div>;
}

function ticksFor(peak: number) {
  const scale = 10 ** Math.floor(Math.log10((peak || 1) / 4));
  return Math.ceil((peak || 1) / (4 * scale)) * scale;
}

type UsageProps = {
  data: Breakdown; groups: UsageGroup[]; unit: string; height?: number;
  line: Point[]; lineLabel: string;
};

function StackedUsage({data,groups,unit,height,line,lineLabel}: UsageProps) {
  const gradientId = "usage-fill-" + useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [highlight, setHighlight] = useState("");
  const totals = groups[0].values.map((_, i) => sum(groups.map(g => g.values[i])));
  const labels = totals.map((_,i) => bucketLabels(data,i));
  const tick = ticksFor(Math.max(...totals.map(t => t ?? 0)));
  const lineTick = ticksFor(line.reduce((max,p) => Math.max(max,p.v), 0));
  const start = data.step === 86400 ? data.from : data.from - data.from % data.step;
  const position = (t: number) => (t-start) / data.step;
  const x = (t: number) => position(t) / totals.length * 100;
  const y = (v: number) => 100 - v / lineTick * 25;
  const path = useMemo(() => smoothPath(line, x, y), [line, start, data.step, totals.length, lineTick]);
  const max = tick * 4;
  const selected = pinned !== null && pinned < totals.length ? pinned : null;
  const active = hover !== null && hover < totals.length ? hover : selected;
  const samples = useMemo(() => {
    const result = new Map<number,Point>();
    for (const p of line) result.set(Math.floor(position(p.t)), p);
    return result;
  }, [line,start,data.step]);
  const sample = active === null ? line[line.length-1] : samples.get(active);
  const amount = (v: number | null) => usageAmount(v, unit);
  const value = (g: UsageGroup) => selected === null ? g.total : g.values[selected];
  const total = selected === null ? sum(totals) : totals[selected];
  const ranked = selected === null ? groups : [...groups].sort((a,b) => byAmount(value(a),value(b)));
  const detail = hover !== null && active !== null && hover !== selected ? active : null;
  const tip = detail === null ? [] : groups.filter(g => g.values[detail] !== null && g.values[detail]! > 0)
    .sort((a,b) => byAmount(a.values[detail], b.values[detail]));
  const step = data.step === 86400 ? "每天" : data.step === 3600 ? "每小时" : "每 " + data.step/60 + " 分钟";
  const last = totals.length - 1;

  return <div onKeyDown={e => { if(e.key === "Escape") {setHover(null); setPinned(null);} }}>
    <div className="usage-info">
      <strong title="柱图合计，只计本窗口内可确认的增量">{amount(total)}</strong>
      {selected === null ? <span>{groups.length} 个项目 · {step}</span>
        : <button className="usage-clear" onClick={() => setPinned(null)} aria-label="取消时段筛选">{labels[selected].detail}<X size={13}/></button>}
      {!!line.length && <span className="usage-legend" title="右轴 · 根据原始采样汇总，累计值可能包含接入前流量">{lineLabel}{sample && " " + amount(sample.v)}</span>}
      {selected === null && !!data.updatedAt && <time>{relTime(data.updatedAt)}更新</time>}
    </div>
    <div className={"usage-plot"+(line.length ? " dual" : "")} style={{height}}>
      {[0,1,2,3,4].map(i => <div className="usage-tick" key={i} style={{bottom: i*25+"%"}}><span>{amount(i*tick)}</span>
        {!!line.length && <span className="usage-right">{amount(i*lineTick)}</span>}
      </div>)}
      {line.length > 1 && <svg className="usage-area" aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--s1)" stopOpacity={0.26} />
            <stop offset="100%" stopColor="var(--s1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={`${path}L${x(line[line.length - 1].t)},100L${x(line[0].t)},100Z`} fill={`url(#${gradientId})`} />
      </svg>}
      <div className="usage-bars" role="group" aria-label="柱形按项目堆叠，折线按右轴显示趋势，点击柱子查看时段明细" onPointerLeave={() => setHover(null)}>
        {totals.map((v,i) => <button key={i}
          className={active === i ? "active" : ""}
          aria-label={labels[i].detail+"，"+(v === null ? "暂无采样" : amount(v))}
          aria-pressed={selected === i}
          onClick={() => { setPinned(selected === i ? null : i); setHover(null); }}
          onPointerEnter={e => { if (e.pointerType !== "touch") setHover(i); }}
          onFocus={e => {if(e.target.matches(":focus-visible")) setHover(i);}}
          onBlur={() => setHover(null)}>
          {groups.map(g => {
            const val = g.values[i];
            return val !== null && val > 0 && <i key={g.id} style={{height:val/max*100+"%",background:g.color,opacity: highlight && g.id !== highlight ? .22 : 1}}/>;
          })}
        </button>)}
      </div>
      {!!line.length && <div className="usage-line" aria-hidden>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={path} fill="none" stroke="var(--s1)" strokeWidth={2}
            strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
        </svg>
        {sample && <i style={{ left:x(sample.t)+"%", top:y(sample.v)+"%" }}/>}
      </div>}
      {Array.from({length:7}, (_,k) => {
        const i = Math.round(k*last/6);
        return <span className={"usage-x"+(k%2 ? " wide" : "")} key={k} style={{left: ((i+.5)/totals.length*100)+"%"}}>{labels[i].tick}</span>;
      })}
      {!line.length && sum(totals) === null && <span className="usage-none">暂无用量记录</span>}
      {detail !== null && <div className="usage-tip" style={detail < totals.length/2
        ? {left: ((detail+1)/totals.length*100)+"%"} : {right: ((last-detail+1)/totals.length*100)+"%"}}>
        <div>{labels[detail].detail}</div>
        <strong>{totals[detail] === null ? "暂无采样" : amount(totals[detail])}</strong>
        {tip.slice(0,previewCount).map(g => <div key={g.id}><i style={{background:g.color}}/><span>{g.name}</span><b>{amount(g.values[detail])}</b></div>)}
        {tip.length > previewCount && <div><span>其他 {tip.length-previewCount} 个项目</span><b>{amount(sum(tip.slice(previewCount).map(g=>g.values[detail])))}</b></div>}
      </div>}
    </div>
    <UsageRanking ranked={ranked} selected={selected} unit={unit} total={total} setHighlight={setHighlight} />
  </div>;
}

function UsageRanking({ranked,selected,unit,total,setHighlight}: {
  ranked: UsageGroup[]; selected: number | null; unit: string; total: number | null; setHighlight?: (id:string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const toggle = (id: string) => setOpen(prev => prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id]);
  const amount = (v: number | null) => usageAmount(v, unit);
  const value = (g: UsageGroup) => selected === null ? g.total : g.values[selected];
  return <>
    <div className="usage-list" aria-label="项目用量排行">
      {(expanded ? ranked : ranked.slice(0,previewCount)).map(g => {
        const multi = g.sources.length > 1;
        const show = open.includes(g.id);
        const content = <>
          {multi ? <ChevronRight className={show ? "rotated" : ""} /> : <ArrowUpRight />}
          <i style={{background:g.color}}/><span title={g.name}>{g.name}</span>
          <b>{amount(value(g))}</b><small>{usageShare(value(g),total)}</small>
        </>;
        return <div key={g.id} onMouseEnter={() => setHighlight?.(g.id)} onMouseLeave={() => setHighlight?.("")}
          onFocus={() => setHighlight?.(g.id)} onBlur={() => setHighlight?.("")}>
          {multi ? <button className="usage-row" aria-expanded={show} onClick={() => toggle(g.id)}>{content}</button>
            : <Link className="usage-row" to={"/projects/"+g.id}>{content}</Link>}
          {multi && show && g.sources.map(s => {
            const part = selected === null ? sum(s.values) : s.values[selected];
            return <Link key={s.metric} className="usage-row usage-part" to={"/projects/"+g.id}>
              <span title={s.label}>{s.label}</span><b>{amount(part)}</b><small>{usageShare(part,total)}</small>
            </Link>;
          })}
        </div>;
      })}
    </div>
    {ranked.length > previewCount && <button className="usage-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起" : "查看全部 " + ranked.length + " 个项目"}<ChevronDown size={14}/>
    </button>}
  </>;
}
