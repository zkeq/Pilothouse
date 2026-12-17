import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Point } from "../lib/types";
import { clock, dayClock, fmtNum } from "../lib/format";

export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function Sparkline({ points, height = 34, color = "var(--s1)", fill = true }: { points?: Point[] | null; height?: number; color?: string; fill?: boolean }) {
  const gid = useId().replace(/:/g, "");
  const pts = points ?? [];
  if (pts.length < 2) return <small className="muted" style={{ minHeight:height, display:"flex", alignItems:"center",gap:6 }}>
    {pts.length===1 && <i style={{width:6,height:6,borderRadius:"50%",background:color}}/>}
    {pts.length===1?"首个采样点 · 等待下次采集":"等待采样"}
  </small>;
  const W = 120;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const span = max - min || 1;
  const t0 = pts[0].t;
  const tspan = pts[pts.length - 1].t - t0 || 1;
  const xy = pts.map((p) => [((p.t - t0) / tspan) * W, height - 2 - ((p.v - min) / span) * (height - 6)] as const);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  return (
    <svg width="100%" height={height} viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" aria-hidden style={{ display: "block" }}>
      {fill && (
        <>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${d}L${W},${height}L0,${height}Z`} fill={`url(#${gid})`} />
        </>
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function niceTicks(min: number, max: number, count = 4) {
  if (max === min) {
    max = min + 1;
  }
  const raw = (max - min) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

// A small increment in a GB counter can be below the configured precision.
function chartNumber(value: number, decimals?: number) {
  const abs = Math.abs(value);
  if (abs > 0 && abs < 0.01) {
    const digits = Math.min(8, 1 - Math.floor(Math.log10(abs)));
    return value.toFixed(Math.max(decimals ?? 0, digits));
  }
  return fmtNum(value, decimals);
}

export interface ChartSeries {
  label: string;
  counter?: string;
  color?: string;
  kind?: "line" | "bar" | "area";
  stack?: string;
  points: Point[];
}

export function smoothPath(points: Point[], x: (t: number) => number, y: (v: number) => number) {
  return points.map((p, j) => {
    const px = x(p.t), py = y(p.v);
    if (j === 0) return "M" + px + "," + py;
    const prev = points[j - 1], dx = (px - x(prev.t)) / 3;
    // Bounded control points keep the curve inside each sample interval.
    return "C" + (px-2*dx) + "," + y(prev.v) + " " + (px-dx) + "," + py + " " + px + "," + py;
  }).join("");
}

export function TimeChart({
  series,
  kind = "area",
  unit = "",
  decimals,
  height: preferredHeight = 190,
  from,
  to,
  timeLabel,
  tooltipTime,
  showAxisUnit,
  formatValue,
  showLegend = true,
  asOf = false,
  bucketMinutes,
}: {
  series: ChartSeries[];
  kind?: "area" | "line" | "bar";
  unit?: string;
  decimals?: number;
  height?: number;
  from?: number;
  to?: number;
  timeLabel?: (ts: number) => string;
  tooltipTime?: (ts: number) => string;
  showAxisUnit?: boolean;
  formatValue?: (v: number) => string;
  showLegend?: boolean;
  asOf?: boolean;
  bucketMinutes?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = width < 480 ? Math.min(148, preferredHeight) : preferredHeight;
  const [hover, setHover] = useState<number | null>(null);
  const touchStart = useRef<{x:number;y:number} | null>(null);
  const gid = useId().replace(/:/g, "");
  const live = series.filter((s) => s.points && s.points.length > 0);
  const bars = live.filter(s => (s.kind ?? kind) === "bar");
  const slots = [...new Set(bars.map((s,i) => s.stack || i))];
  const offsets = new Map<string,number>();
  const columns = bars.map((s,i) => s.points.map(p => {
    const key = JSON.stringify([s.stack || i,p.t,p.v < 0]);
    const base = offsets.get(key) ?? 0;
    offsets.set(key, base+p.v);
    return {base,top:base+p.v};
  }));

  const samples = live.flatMap(s => s.points);
  const geo = useMemo(() => {
    const all = samples;
    if (!all.length || width < 40) return null;
    let t0 = from ?? Infinity, t1 = to ?? 0, vmin = 0, vmax = 0;
    for (const p of all) {
      t0 = Math.min(t0, p.t);
      t1 = Math.max(t1, p.t);
      vmin = Math.min(vmin, p.v);
      vmax = Math.max(vmax, p.v);
    }
    for (const v of offsets.values()) { vmin = Math.min(vmin,v); vmax = Math.max(vmax,v); }
    const ticks = niceTicks(vmin, vmax * 1.02 || 1, width < 480 ? 3 : 5);
    const yMin = ticks[0];
    const yMax = ticks[ticks.length - 1];
    const tickLabels = ticks.map(t => formatValue?.(t) ?? chartNumber(t) + (showAxisUnit ? " " + unit : ""));
    const padL = Math.max(width < 400 ? 38 : 45, ...tickLabels.map(label => Math.ceil(label.length * 6.5) + 10));
    const padR = 9;
    const padT = 8;
    const padB = 22;
    const iw = width - padL - padR;
    const ih = height - padT - padB;
    const x = (t: number) => padL + ((t - t0) / (t1 - t0 || 1)) * iw;
    const y = (v: number) => padT + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;
    return { t0, t1, ticks, tickLabels, x, y, padL, padT, iw, ih, yMin };
  }, [samples, width, height, from, to, showAxisUnit, unit, formatValue]);

  const fmt = (v: number) => chartNumber(v, decimals);
  const span = geo ? geo.t1 - geo.t0 : 0;
  const tfmt = timeLabel ?? (span > 86400 * 1.5 ? dayClock : clock);

  const tickFractions = timeLabel && width > 540 ? Array.from({length:9},(_,i)=>i/8) : width < 400 || (width < 580 && tfmt === dayClock) ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1];
  const intervalTime = (t: number) => {
    if (!bucketMinutes) return dayClock(t);
    const end = t + bucketMinutes * 60;
    return dayClock(t) + " – " + clock(end) + (end > Date.now()/1000 ? " · 统计中" : "");
  };
  const onMove = (e: RPointerEvent) => {
    if (!geo || !live.length) return;
    if (e.pointerType==="touch" && e.type==="pointermove" && touchStart.current) {
      const dx = Math.abs(e.clientX - touchStart.current.x);
      if (dx < 5 || dx < Math.abs(e.clientY - touchStart.current.y)) return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const base = live[0].points;
    if (timeLabel && px > geo.x(base[base.length-1].t) + 5) {
      setHover(null);
      return;
    }
    let best = 0;
    let bd = Infinity;
    // Independent counters can have different missing intervals.
    const points = asOf || bucketMinutes || bars.length ? samples : base;
    points.forEach((p) => {
      const d = Math.abs(geo.x(p.t) - px);
      if (d < bd) {
        bd = d;
        best = p.t;
      }
    });
    setHover(best);
  };

  // Preserve the selected time when LIVE refreshes the current reading.
  const windowSeconds = from && to ? Math.round((to-from)/60) : 0;
  useEffect(() => setHover(null), [width, windowSeconds, bucketMinutes, unit]);
  useEffect(() => {
    if (hover === null) return;
    const dismiss = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setHover(null); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [hover === null]);
  const hoverT = hover !== null && geo && hover>=geo.t0 && hover<=geo.t1 && samples.some(p=>p.t===hover) ? hover : undefined;
  const readingAt = ({points: pts, counter}: ChartSeries, t: number) => {
    if (asOf && !bucketMinutes) {
      // Independently sampled projects may have started at different times.
      const midnight = Math.floor((t + 28800) / 86400) * 86400 - 28800;
      for (let i = pts.length - 1; i >= 0; i--) {
        if (pts[i].t > t) continue;
        if (counter === "daily" && pts[i].t < midnight) return undefined;
        return pts[i];
      }
      return undefined;
    }
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    return bucketMinutes && best.t !== t ? undefined : best;
  };

  return (
    <div className="chart-wrap" ref={ref} onBlur={() => setHover(null)} tabIndex={-1} style={{ minHeight: height }}>
      {live.length>0 && live.every(s=>s.points.length===1) && <small className="muted" style={{display:"block",marginBottom:6}}>首个采样点 · 下次采集后显示趋势线</small>}
      {showLegend && live.length > 1 && (
        <div className="legend">
          {live.map((s, i) => (
            <span key={s.label}>
              <i style={{ background: s.color ?? SERIES[i % SERIES.length] }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      {!geo ? (
        <div className="muted" style={{ height, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12.5 }}>
          {width < 40 ? "" : "暂无数据 · 等待首次采集"}
        </div>
      ) : (
        <svg width={width} height={height} onPointerDown={e=>{
          if (e.pointerType==="touch") touchStart.current={x:e.clientX,y:e.clientY};
          else onMove(e);
        }} onPointerMove={onMove} onPointerUp={e=>{
          if (e.pointerType==="touch") onMove(e);
          touchStart.current=null;
        }} onPointerCancel={() => {touchStart.current=null}} onPointerLeave={e => { if (e.pointerType === "mouse") setHover(null); }} style={{ display: "block", touchAction: "pan-y" }}>
          <defs>
            {live.map((s, i) => (
              <linearGradient key={i} id={`${gid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color ?? SERIES[i % SERIES.length]} stopOpacity={live.length > 1 ? 0.2 : 0.26} />
                <stop offset="100%" stopColor={s.color ?? SERIES[i % SERIES.length]} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {geo.ticks.map((t, i) => (
            <g key={t}>
              <line x1={geo.padL} x2={geo.padL + geo.iw} y1={geo.y(t)} y2={geo.y(t)} stroke="var(--line)" strokeDasharray={t === geo.yMin ? undefined : "2 4"} />
              <text x={geo.padL - 8} y={geo.y(t) + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)" fontFamily="var(--font-mono)">
                {geo.tickLabels[i]}
              </text>
            </g>
          ))}
          {tickFractions.map((f, i) => {
            const t = geo.t0 + (geo.t1 - geo.t0) * f;
            return (
              <text key={i} x={geo.x(t)} y={height - 5} textAnchor={i === 0 ? "start" : f === 1 ? "end" : "middle"} fontSize="10.5" fill="var(--muted)" fontFamily="var(--font-mono)">
                {tfmt(t)}
              </text>
            );
          })}
          {bars.map((s,j) => {
            const slot = slots.indexOf(s.stack || j);
            const span = Math.min(70, geo.iw / Math.max(1,...bars.map(b=>b.points.length)) * .72);
            const bw = span / slots.length;
            return s.points.map((p,k) => {
              const {base,top} = columns[j][k];
              const x = Math.min(geo.padL+geo.iw-span,Math.max(geo.padL,geo.x(p.t)-span/2));
              return <rect key={k} x={x+slot*bw} y={geo.y(Math.max(base,top))}
                width={bw} height={Math.abs(geo.y(base)-geo.y(top))} fill={s.color ?? SERIES[live.indexOf(s)%SERIES.length]}
                opacity={hoverT===undefined || hoverT===p.t ? .94 : .5}/>;
            });
          })}
          {live.map((s, i) => {
                if ((s.kind ?? kind) === "bar") return null;
                const d = smoothPath(s.points, geo.x, geo.y);
                const last = s.points[s.points.length - 1];
                return (
                  <g key={s.label}>
                    {(s.kind ?? kind) === "area" && <path d={`${d}L${geo.x(last.t)},${geo.y(geo.yMin)}L${geo.x(s.points[0].t)},${geo.y(geo.yMin)}Z`} fill={`url(#${gid}-${i})`} />}
                    <path d={d} fill="none" stroke={s.color ?? SERIES[i % SERIES.length]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                    {hoverT === undefined && <circle cx={geo.x(last.t)} cy={geo.y(last.v)} r={3.7} fill={s.color ?? SERIES[i % SERIES.length]} stroke="var(--panel)" strokeWidth={1.5} />}
                  </g>
                );
              })}
          {hoverT !== undefined && (
            <g>
              <line x1={geo.x(hoverT)} x2={geo.x(hoverT)} y1={geo.padT} y2={geo.padT + geo.ih} stroke="var(--text-2)" strokeOpacity="0.45" />
              {live.map((s, i) => {
                  if ((s.kind ?? kind) === "bar") return null;
                  const p = readingAt(s, hoverT);
                  if (!p) return null;
                  return <circle key={i} cx={geo.x(p.t)} cy={geo.y(p.v)} r={4} fill={s.color ?? SERIES[i % SERIES.length]} stroke="var(--panel)" strokeWidth="2" />;
                })}
            </g>
          )}
        </svg>
      )}
      {geo && hoverT !== undefined && (
        <div className="chart-tip" style={{ left: Math.min(Math.max(geo.x(hoverT), Math.min(width / 2, 110)), Math.max(width / 2, width - 110)), top: live.length > 1 ? 28 : 4 }}>
          <div className="muted mono" style={{ fontSize: 11, marginBottom: 4 }}>
            {(tooltipTime ?? intervalTime)(hoverT)}
          </div>
          {live.map((s, i) => {
            const p = readingAt(s, hoverT);
            return (
              <div className="tip-row" key={s.label}>
                <span className="row" style={{ gap: 6 }}>
                  <span className="swatch" style={{ background: s.color ?? SERIES[i % SERIES.length] }} />
                  <span className="text2">{s.label}</span>
                </span>
                <span className="mono tnum">
                  {!p ? "—" : formatValue ? formatValue(p.v) : <>{fmt(p.v)}
                  {unit && <span className="muted"> {unit}</span>}</>}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Gauge({ value, max = 100, unit = "%", warn = 80, crit = 90, label }: { value?: number; max?: number; unit?: string; warn?: number; crit?: number; label?: string }) {
  const v = value ?? 0;
  const pct = Math.max(0, Math.min(1, v / (max || 100)));
  const r = 46;
  const C = Math.PI * r;
  const color = v >= crit ? "var(--down)" : v >= warn ? "var(--warn)" : "var(--ok)";
  const state = v >= crit ? "已超过危险线" : v >= warn ? "接近上限" : "健康";
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
      <svg width="100%" viewBox="0 0 120 70" style={{ maxWidth: 180 }} aria-label={`${fmtNum(v)}${unit}`}>
        <path d="M14 62 A46 46 0 0 1 106 62" fill="none" stroke="var(--panel-3)" strokeWidth="9" strokeLinecap="round" />
        <path d="M14 62 A46 46 0 0 1 106 62" fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${C * pct} ${C}`} style={{ transition: "stroke-dasharray .6s" }} />
        {[warn, crit].map((th, i) => {
          const a = Math.PI * (1 - Math.min(1, th / (max || 100)));
          return <line key={i} x1={60 + Math.cos(a) * 38} y1={62 - Math.sin(a) * 38} x2={60 + Math.cos(a) * 54} y2={62 - Math.sin(a) * 54} stroke="var(--bg)" strokeWidth="2" />;
        })}
        <text x="60" y="56" textAnchor="middle" fontSize="22" fontWeight="600" fill="var(--text)" fontFamily="var(--font-display)">
          {value === undefined ? "—" : fmtNum(v)}
          <tspan fontSize="11" fill="var(--muted)">
            {unit}
          </tspan>
        </text>
      </svg>
      <div className="row" style={{ gap: 6, fontSize: 12 }}>
        <span className="swatch" style={{ background: color, borderRadius: "50%" }} />
        <span className="text2">{label || state}</span>
      </div>
    </div>
  );
}

const TASK_COLORS: Record<string, string> = { success: "var(--ok)", failed: "var(--down)", running: "var(--s1)", queued: "var(--faint)", cancelled: "var(--unknown)" };

export function HourBars({ hourly, height = 46 }: { hourly: Record<string, number>[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = hourly.map((h) => Object.values(h).reduce((a, b) => a + b, 0));
  const max = Math.max(1, ...totals);
  return (
    <div style={{ position: "relative" }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height }} onPointerLeave={() => setHover(null)}>
        {hourly.map((h, i) => {
          const order = ["failed", "running", "queued", "cancelled", "success"];
          return (
            <div key={i} onPointerEnter={() => setHover(i)} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 1, cursor: "default" }}>
              {totals[i] === 0 ? (
                <div style={{ height: 2, background: "var(--panel-3)", borderRadius: 1 }} />
              ) : (
                order
                  .filter((k) => h[k])
                  .map((k) => <div key={k} style={{ height: `${(h[k] / max) * 100}%`, minHeight: 3, background: TASK_COLORS[k], borderRadius: 2, opacity: hover === null || hover === i ? 1 : 0.5 }} />)
              )}
            </div>
          );
        })}
      </div>
      {hover !== null && totals[hover] > 0 && (
        <div className="chart-tip" style={{ left: `${((hover + 0.5) / 24) * 100}%`, top: -8, transform: "translate(-50%, -100%)" }}>
          <div className="muted mono" style={{ fontSize: 11 }}>
            {23 - hover === 0 ? "最近 1 小时" : `${23 - hover} 小时前`}
          </div>
          {Object.entries(hourly[hover]).map(([k, v]) => (
            <div className="tip-row" key={k}>
              <span className="row" style={{ gap: 6 }}>
                <span className="swatch" style={{ background: TASK_COLORS[k] }} />
                {({ success: "成功", failed: "失败", running: "运行中", queued: "排队", cancelled: "取消" } as Record<string, string>)[k] ?? k}
              </span>
              <span className="mono">{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export { TASK_COLORS };
