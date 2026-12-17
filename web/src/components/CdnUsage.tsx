import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartArea, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { fmtNum } from "../lib/format";
import type { Point } from "../lib/types";
import { TimeChart } from "./charts";
import "./cdn-usage.css";

const items = {
  traffic: { name: "流量", color: "var(--s1)" },
  bandwidth: { name: "峰值带宽", color: "var(--s4)" },
  request: { name: "请求数", color: "var(--s2)" },
  flux_hitrate: { name: "流量命中率", color: "var(--s3)" },
};
type Metric = keyof typeof items;
type Usage = {
  start: number;
  fetchedAt: number;
  area: string;
  series: Partial<Record<Metric, { value: number | null; points: Point[] }>>;
};

function scale(key: Metric, value: number) {
  const bytes = key === "traffic";
  const units = bytes ? ["B", "KB", "MB", "GB", "TB"] : ["bps", "Kbps", "Mbps", "Gbps", "Tbps"];
  const base = bytes ? 1024 : 1000;
  if (key === "request") return { divisor: 1, unit: "次", digits: 0 };
  if (key === "flux_hitrate") return { divisor: 1, unit: "%", digits: 2 };
  let i = 0;
  while (i < units.length - 1 && value >= base ** (i + 1)) i++;
  return { divisor: base ** i, unit: units[i], digits: i ? 2 : 0 };
}

function summary(key: Metric, value?: number | null) {
  if (value == null) return "—";
  const { divisor, digits, unit } = scale(key, value);
  return fmtNum(value / divisor, digits) + (key === "request" ? "" : unit === "%" ? unit : " " + unit);
}

function beijing(t: number) {
  return new Date((t + 8 * 3600) * 1000).toISOString().slice(11, 16);
}

export function CdnUsage({ project, resource, provider }: { project: string; resource: string; provider: string }) {
  const [selected, select] = useState<Metric>("traffic");
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["cdn-usage", project, resource],
    queryFn: ({signal}) => api<Usage>("GET", "/api/projects/" + project + "/resources/" + resource + "/cdn-usage", undefined, signal),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 300_000,
  });
  const usage = data?.series?.[selected];
  const points = usage?.points ?? [];
  const { divisor, unit, digits } = scale(selected, Math.max(0, ...points.map(p => p.v)));
  const label = selected === "bandwidth" ? "带宽" : items[selected].name;
  const time = (t: number) => t === (data?.start ?? 0) + 86400 ? "24:00" : beijing(t);
  return (
    <section className="cdn-usage" aria-label="CDN 今日用量" aria-busy={isFetching}>
      <div className="cdn-head">
        <div>
          <h3><ChartArea size={17}/>今日用量</h3>
          <small>{provider} · 北京时间 · 每 5 分钟{data?.area && (data.area === "oversea" ? " · 境外" : " · 境内")}</small>
        </div>
        <button type="button" className="btn sm ghost" aria-label="刷新今日用量" disabled={isFetching} onClick={() => refetch()}>
          <RefreshCw size={13} className={isFetching ? "spin" : ""}/>
          {isFetching ? "查询中" : data?.fetchedAt ? beijing(data.fetchedAt) + " 更新" : "重试"}
        </button>
      </div>
      {error && <div role="alert" className="notice error">{error.message}</div>}
      {!error && !data && <div className="skel" style={{height:230}}/>}
      {data?.series && <>
        <div className="cdn-metrics" role="group" aria-label="选择用量曲线">
          {(Object.keys(items) as Metric[]).map(key => (
            <button key={key} aria-pressed={key === selected} onClick={() => select(key)}
              style={{borderBottomColor: selected === key ? items[key].color : undefined}}>
              <span><i style={{background:items[key].color}}/>{items[key].name}</span>
              <strong>{summary(key, data.series[key]?.value)}</strong>
            </button>
          ))}
        </div>
        {points.length ? <TimeChart key={selected} height={194} from={data.start} to={data.start + 86400}
          timeLabel={time} tooltipTime={t => time(t) + " – " + time(t + 300)}
          series={[{ label, color:items[selected].color, points:points.map(p=>({ t:p.t, v:p.v/divisor })) }]}
          unit={unit} decimals={digits} showAxisUnit/>
        : <div className="cdn-empty">{usage ? "今日暂无完整的 5 分钟数据" : "厂商暂未返回" + label + "，请稍后刷新"}</div>}
        <small>按域名直接查询 · 近期数据可能有延迟</small>
      </>}
    </section>
  );
}
