import { TrendSkeleton } from "./Skeletons";
import { useId, useMemo, useState, type CSSProperties } from "react";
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
const requestTicks = new Intl.NumberFormat("zh-CN", {notation:"compact",maximumFractionDigits:2});
const periods: BoardRange[] = ["1h", "6h", "24h", "7d", "30d"];
const byAmount = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);
const projectColor = (color: string) => ({"--project-color":color} as CSSProperties);

type ProjectSelection = {
  id: string;
  highlight: string;
  toggle: (id: string) => void;
  preview: (id: string) => void;
};

export function UsageTrend({chart, projects}: {chart: Widget; projects: Overview["projects"]}) {
  const initial = boardRange(chart.config.range);
  const [range, setRange] = useState(initial);
  // Keep the selected project when a range change temporarily unmounts the plot.
  const [project, setProject] = useState("");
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
  const overlay = chart.config.usageLayout === "projectOverlay";
  const perProject = (overlay || chart.config.usageLayout === "projects") && !chart.config.view?.code;
  const dailyRequests = overlay && minutes && data?.step === 86400 && Array.isArray(chartData?.requestSeries);
  const aggregate = useMemo(() => data && !perProject
    ? [{project:"", color:"var(--s1)", points:totalTrend(chartData?.series ?? [],data,minutes)}]
    : [], [data,chartData,minutes,perProject]);
  const daily = chartData?.series?.some((s: {counter?: string}) => s.counter === "daily" || !s.counter);
  const lineLabel = minutes ? minutes + " 分钟合计" : chartData?.usageCurve !== "cumulative"
    ? "分时合计" : daily ? "当日累计" : "累计总量";
  const options = periods.includes(initial) ? periods : [...periods,initial].sort((a,b) => rangeHours(a)-rangeHours(b));

  return <section className="panel trend usage-trend" onKeyDown={e => {if (e.key === "Escape") setProject("");}}>
    <div className="dash-title">
      <h2>{perProject && !overlay ? <ChartSpline /> : <ChartColumnStacked />}{chart.title}
        {perProject && chartData?.usageCurve && <small className="curve-mode">{dailyRequests ? "按天" : usageCurveLabel(chartData.usageCurve,minutes)}</small>}
      </h2>
      <div className="period" role="group" aria-label="用量时间范围">
        {options.map(p => <button key={p} aria-pressed={range === p} onClick={() => setRange(p)}>{p.replace("d", " 天")}</button>)}
      </div>
    </div>
    {chartData && chart.config.view?.code ? <div className="usage-view" style={{height:chart.config.view.height,overflow:"auto"}}><WidgetBody w={{...chart,data:chartData}}/></div>
      : perProject && chartData && groups.length ? <ProjectUsage chart={{...chart,data:chartData}} groups={groups} range={range}
          focus={project} setFocus={setProject} />
      : data && groups.length ? <StackedUsage key={range} lines={aggregate} lineLabel={lineLabel} height={chart.config.view?.height} data={data} groups={groups} unit={chart.config.unit ?? ""} />
      : query.isLoading ? <TrendSkeleton bars={overlay || !perProject} height={chart.config.view?.height}/>
      : <div className="usage-empty" role="status">{query.isError ? <>用量加载失败 <button onClick={() => query.refetch()}>重试</button></> : "该时段暂无用量记录"}</div>}
  </section>;
}

function ProjectUsage({chart: {config, data}, groups, range, focus, setFocus}: {
  chart: Widget; groups: UsageGroup[]; range: BoardRange; focus: string; setFocus: (id:string) => void;
}) {
  const [preview, setPreview] = useState("");
  const unit = config.unit ?? "";
  const overlay = config.usageLayout === "projectOverlay";
  const requests = overlay && (Array.isArray(data.requestSeries) || config.view?.requestLines === true);
  const {ranked,series} = useMemo(() => {
    const window = overlay ? data.breakdown : {from:data.from, to:data.to};
    const trends = projectTrends(data.series ?? [], window, data.usageBucketMinutes,
      requests ? data.requestSeries ?? data.inputs ?? [] : undefined);
    const palette = [...SERIES, "var(--stack-8)", "var(--stack-9)"];
    const byId = new Map(groups.map(g => [g.id,g]));
    const series = trends.map((s,i) => {
      const group = byId.get(s.project);
      const color = s.color ?? (overlay ? group?.color : palette[i]) ?? `hsl(${(i * 137.5) % 360} 65% 55%)`;
      return {...s, label:group?.name ?? s.project, color};
    });
    const colors = new Map(series.map(s => [s.project,s.color]));
    return {series, ranked: groups.map(g => ({...g, color:colors.get(g.id) ?? g.color}))};
  }, [data, groups, overlay, requests]);
  const single = series.find(s => s.project === focus);
  const visible = useMemo(() => single ? [single] : series, [single,series]);
  const selection: ProjectSelection = {
    id: single?.project ?? "",
    highlight: single?.project ?? preview,
    toggle: id => { setPreview(""); setFocus(id === focus ? "" : id); },
    preview: id => setPreview(single ? "" : id),
  };
  return <div className="project-usage" onKeyDown={e => {if (e.key === "Escape") setPreview("");}}>
    <div className="legend" role="group" aria-label="选择项目联动查看趋势和排行，再次选择恢复全部">
      {series.map(s => <button key={s.project} aria-pressed={single === s}
        data-highlight={selection.highlight === s.project} style={projectColor(s.color)}
        title={single === s ? "显示全部项目" : "选择 " + s.label}
        onPointerEnter={e => { if (e.pointerType === "mouse") selection.preview(s.project); }}
        onPointerLeave={() => selection.preview("")}
        onClick={() => selection.toggle(s.project)}>
        <i style={{background:s.color}} />{s.label}
      </button>)}
    </div>
    {overlay ? <StackedUsage key={range+":"+data.breakdown.step} data={data.breakdown} groups={ranked} selection={selection}
      lines={visible} unit={unit} requests={requests} interval={data.usageBucketMinutes} height={config.view?.height} fill={config.kind !== "line"} />
    : <>
      <TimeChart key={focus} series={visible} showLegend={false} asOf
        from={data.from} to={data.to} unit={unit} showAxisUnit decimals={config.decimals}
        formatValue={/^(B|KB|MB|GB|TB|PB)$/.test(unit) ? v => usageAmount(v, unit) : undefined}
        kind={config.kind === "line" ? "line" : "area"} height={config.view?.height ?? 213} bucketMinutes={data.usageBucketMinutes} />
      <div className="usage-caption">时段内新增用量{data.breakdown.updatedAt > 0 && <time>{relTime(data.breakdown.updatedAt)}更新</time>}</div>
      <UsageRanking ranked={ranked} selected={null} unit={unit} total={sum(groups.map(g => g.total))} selection={selection} />
    </>}
  </div>;
}

function ticksFor(peak: number) {
  const scale = 10 ** Math.floor(Math.log10((peak || 1) / 4));
  return Math.ceil((peak || 1) / (4 * scale)) * scale;
}

type UsageProps = {
  data: Breakdown; groups: UsageGroup[]; unit: string; height?: number;
  lines: {project:string; color:string; points:Point[]}[];
  lineLabel?: string; fill?: boolean; selection?: ProjectSelection; requests?: boolean; interval?: number;
};

function StackedUsage({data,groups,unit,height,lines,lineLabel,fill = true,selection,requests,interval}: UsageProps) {
  const gradientId = "usage-fill-" + useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [rowHover, setRowHover] = useState("");
  const highlight = selection?.highlight ?? rowHover;
  const totals = useMemo(()=>groups[0].values.map((_, i) => sum(groups.map(g => g.values[i]))),[groups]);
  const labels = useMemo(()=>totals.map((_,i) => bucketLabels(data,i)),[totals,data]);
  const tick = ticksFor(Math.max(...totals.map(t => t ?? 0)));
  const lineStep = ticksFor(lines.reduce((max,s) => s.points.reduce((m,p) => Math.max(m,p.v),max), 0));
  const lineTick = requests ? Math.ceil(lineStep) : lineStep;
  const start = data.step === 86400 ? data.from : data.from - data.from % data.step;
  const position = (t: number) => (t-start) / data.step;
  // Position each request sample inside its own interval, independent of the bar width.
  const offset = interval ? (data.step === 86400 ? .5 : Math.min(1, interval * 60 / data.step) / 2) : 0;
  const x = (t: number) => (Math.max(0, position(t)) + offset) / totals.length * 100;
  const y = (v: number) => 100 - v / lineTick * 25;
  const curves = useMemo(() => lines.filter(s => s.points.length).map((s,i) => {
    const samples = new Map<number,Point>();
    for (const p of s.points) samples.set(Math.floor(position(p.t)), p);
    const last = s.points[s.points.length-1];
    const path = smoothPath(s.points, x, y);
    return {...s, path, samples, last, gid:gradientId+"-"+i,
      area: s.points.length > 1 ? `${path}L${x(last.t)},100L${x(s.points[0].t)},100Z` : ""};
  }), [lines, start, data.step, totals.length, lineTick, gradientId,offset]);
  const max = tick * 4;
  const selected = pinned !== null && pinned < totals.length ? pinned : null;
  const active = hover !== null && hover < totals.length ? hover : selected;
  const sampleAt = (s: typeof curves[number]) => active === null ? s.last : s.samples.get(active);
  const inspected = requests && highlight ? curves.find(s => s.project === highlight)
    : curves.length === 1 ? curves[0] : undefined;
  const sample = inspected && sampleAt(inspected);
  const dim = (project: string) => highlight && project && project !== highlight ? .18 : 1;
  const amount = (v: number | null) => usageAmount(v, unit);
  const value = (g: UsageGroup) => selected === null ? g.total : g.values[selected];
  const total = selected === null ? sum(totals) : totals[selected];
  const ranked = selected === null ? groups : [...groups].sort((a,b) => byAmount(value(a),value(b)));
  const detail = hover !== null && active !== null && hover !== selected ? active : null;
  const tip = detail === null ? [] : groups.filter(g => g.values[detail] !== null && g.values[detail]! > 0)
    .sort((a,b) => byAmount(a.values[detail], b.values[detail]));
  const step = data.step === 86400 ? "每天" : data.step === 3600 ? "每小时" : "每 " + data.step/60 + " 分钟";
  const last = totals.length - 1;
  // Older servers may still return thousands of fine-grained bars.
  const dense = totals.length > 360;
  const stacks = useMemo(() => {
    if (!dense) return [];
    const base = Array(totals.length).fill(0);
    return groups.map(g => {
      let path = "";
      g.values.forEach((value,i) => {
        if (!value) return;
        const h = value/max*100;
        path += "M"+(i+.5)+","+(100-base[i]).toFixed(3)+"v-"+h.toFixed(3);
        base[i] += h;
      });
      return {id:g.id,color:g.color,path};
    });
  }, [dense, groups, max, totals.length]);
  const bucketAt = (e: {clientX:number; currentTarget: Element}) => {
    const box=e.currentTarget.getBoundingClientRect();
    return Math.min(last,Math.max(0,Math.floor((e.clientX-box.left)/box.width*totals.length)));
  };

  return <div onKeyDown={e => { if(e.key === "Escape") {setHover(null); setPinned(null);} }}>
    <div className="usage-info">
      <strong title="柱图合计，只计本窗口内可确认的增量">{amount(total)}</strong>
      {selected === null ? <span>{groups.length} 个项目 · {step}</span>
        : <button className="usage-clear" onClick={() => setPinned(null)} aria-label="取消时段筛选">{labels[selected].detail}<X size={13}/></button>}
      {requests ? <span className="usage-axes">左轴 · 流量　右轴 · {interval ? data.step === 86400 ? "每日请求数" : "分时请求数" : "累计请求数"}
        {sample ? " " + usageAmount(sample.v,"次") : (!curves.length || highlight) && " 暂无数据"}
      </span> : !!curves.length && (lineLabel
        ? <span className="usage-legend" title="右轴 · 根据原始采样汇总，累计值可能包含接入前流量">{lineLabel}{sample && " " + amount(sample.v)}</span>
        : <span className="usage-axes">左轴 · 新增用量　右轴 · 项目折线{sample && " " + amount(sample.v)}</span>)}
      {selected === null && !!data.updatedAt && <time>{relTime(data.updatedAt)}更新</time>}
    </div>
    <div className={"usage-plot"+(curves.length ? " dual" : "")} style={{height}}>
      {[0,1,2,3,4].map(i => <div className="usage-tick" key={i} style={{bottom: i*25+"%"}}><span>{amount(i*tick)}</span>
        {!!curves.length && <span className="usage-right">{requests
          ? requestTicks.format(i*lineTick)+" 次" : amount(i*lineTick)}</span>}
      </div>)}
      {fill && curves.length > 0 && <svg className="usage-area" aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          {curves.map(s => <linearGradient key={s.project} id={s.gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={s.color} stopOpacity={curves.length > 1 ? 0.2 : 0.26} />
            <stop offset="100%" stopColor={s.color} stopOpacity={0} />
          </linearGradient>)}
        </defs>
        {curves.map(s => s.area && <path key={s.project} d={s.area} opacity={dim(s.project)} fill={`url(#${s.gid})`} />)}
      </svg>}
      <div className="usage-bars" role="group" aria-label="柱形按项目堆叠，折线按右轴显示趋势，点击柱子查看时段明细" onPointerLeave={() => setHover(null)}>
        {dense ? <svg viewBox={"0 0 "+totals.length+" 100"} width="100%" height="100%" preserveAspectRatio="none"
          tabIndex={0} role="slider" aria-label="选择流量时段" aria-valuemin={0} aria-valuemax={last}
          aria-valuenow={active??last} aria-valuetext={labels[active??last].detail+" "+amount(totals[active??last])}
          onPointerMove={e=>{if(e.pointerType!=="touch")setHover(bucketAt(e));}}
          onPointerLeave={()=>selection?.preview("")} onBlur={()=>setHover(null)}
          onClick={e=>{const i=bucketAt(e);setPinned(selected===i?null:i);setHover(null);}}
          onKeyDown={e=>{
            const i=active??last;
            if(e.key==="ArrowLeft"||e.key==="ArrowRight")setHover(Math.min(last,Math.max(0,i+(e.key==="ArrowLeft"?-1:1))));
            else if(e.key==="Home"||e.key==="End")setHover(e.key==="Home"?0:last);
            else if(e.key==="Enter"||e.key===" ")setPinned(selected===i?null:i);
            else return;
            e.preventDefault();
          }}>
          {stacks.map(g=><path key={g.id} stroke={g.color} opacity={dim(g.id)} d={g.path}
            onPointerEnter={e=>{if(e.pointerType==="mouse")selection?.preview(g.id);}}
            onPointerLeave={()=>selection?.preview("")}/>)}
          {active!==null&&<path d={"M"+(active+.5)+",0V100"} stroke="var(--text)" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
        </svg> : totals.map((v,i) => <button key={i}
          className={active === i ? "active" : ""}
          aria-label={labels[i].detail+"，"+(v === null ? "暂无采样" : amount(v))}
          aria-pressed={selected === i}
          onClick={e => {
            const id = (e.target as HTMLElement).dataset.project;
            if (selection && id) {
              selection.toggle(id);
              setPinned(selected === i && selection.id === id ? null : i);
            } else setPinned(selected === i ? null : i);
            setHover(null);
          }}
          onPointerEnter={e => { if (e.pointerType !== "touch") setHover(i); }}
          onFocus={e => {if(e.target.matches(":focus-visible")) setHover(i);}}
          onBlur={() => setHover(null)}>
          {groups.map(g => {
            const val = g.values[i];
            return val !== null && val > 0 && <i key={g.id} data-project={g.id}
              onPointerEnter={e => { if (e.pointerType === "mouse") selection?.preview(g.id); }}
              onPointerLeave={() => selection?.preview("")}
              style={{height:val/max*100+"%",background:g.color,opacity:dim(g.id)}}/>;
          })}
        </button>)}
      </div>
      {!!curves.length && <div className="usage-line" aria-hidden>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {curves.map(s => <path key={s.project} d={s.path} fill="none" stroke={s.color} strokeWidth={2}
            strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity={dim(s.project)}/>)}
        </svg>
        {curves.map(s => {
          const p = sampleAt(s);
          return p && <i key={s.project} style={{left:x(p.t)+"%", top:y(p.v)+"%", background:s.color, opacity:dim(s.project)}}/>;
        })}
      </div>}
      {Array.from({length:Math.min(7,last+1)}, (_,k) => {
        const i = Math.round(k*last/Math.max(1,Math.min(6,last)));
        return <span className={"usage-x"+(last>3 && k%2 && i!==last ? " wide" : "")} key={k} style={{left: ((i+.5)/totals.length*100)+"%"}}>{labels[i].tick}</span>;
      })}
      {!curves.length && sum(totals) === null && <span className="usage-none">暂无用量记录</span>}
      {detail !== null && <div className="usage-tip" style={detail < totals.length/2
        ? {left: ((detail+1)/totals.length*100)+"%"} : {right: ((last-detail+1)/totals.length*100)+"%"}}>
        <div>{labels[detail].detail}</div>
        <strong>{totals[detail] === null ? "暂无采样" : amount(totals[detail])}</strong>
        {tip.slice(0,previewCount).map(g => <div key={g.id}><i style={{background:g.color}}/><span>{g.name}</span><b>{amount(g.values[detail])}</b></div>)}
        {tip.length > previewCount && <div><span>其他 {tip.length-previewCount} 个项目</span><b>{amount(sum(tip.slice(previewCount).map(g=>g.values[detail])))}</b></div>}
      </div>}
    </div>
    <UsageRanking ranked={ranked} selected={selected} unit={unit} total={total}
      selection={selection} setHighlight={setRowHover} />
  </div>;
}

function UsageRanking({ranked,selected,unit,total,setHighlight,selection}: {
  ranked: UsageGroup[]; selected: number | null; unit: string; total: number | null; setHighlight?: (id:string) => void;
  selection?: ProjectSelection;
}) {
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const toggle = (id: string) => setOpen(prev => prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id]);
  const amount = (v: number | null) => usageAmount(v, unit);
  const value = (g: UsageGroup) => selected === null ? g.total : g.values[selected];
  const rows = expanded ? ranked : ranked.filter((g,i) => i < previewCount || g.id === selection?.highlight);
  const preview = selection?.preview ?? setHighlight;
  return <>
    <div className="usage-list" aria-label="项目用量排行">
      {rows.map(g => {
        const multi = g.sources.length > 1;
        const show = open.includes(g.id);
        const icon = multi ? <ChevronRight className={show ? "rotated" : ""} /> : <ArrowUpRight />;
        const content = <>
          <i style={{background:g.color}}/><span title={g.name}>{g.name}</span>
          <b>{amount(value(g))}</b><small>{usageShare(value(g),total)}</small>
        </>;
        return <div key={g.id}
          onPointerEnter={e => {if (e.pointerType === "mouse") preview?.(g.id);}}
          onPointerLeave={() => preview?.("")}
          onFocus={e => {if(e.target.matches(":focus-visible")) preview?.(g.id);}} onBlur={() => preview?.("")}>
          {selection ? <div className="usage-linked" style={projectColor(g.color)} data-highlight={selection.highlight === g.id}>
            {multi ? <button className="usage-action" aria-expanded={show} aria-label={g.name+" 来源明细"} onClick={() => toggle(g.id)}>{icon}</button>
              : <Link className="usage-action" aria-label={"打开 "+g.name} to={"/projects/"+g.id}>{icon}</Link>}
            <button className="usage-row" aria-pressed={selection.id === g.id} onClick={() => selection.toggle(g.id)}>{content}</button>
          </div> : multi ? <button className="usage-row" aria-expanded={show} onClick={() => toggle(g.id)}>{icon}{content}</button>
            : <Link className="usage-row" to={"/projects/"+g.id}>{icon}{content}</Link>}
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
