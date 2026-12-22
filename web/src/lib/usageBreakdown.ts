export type Amount = number | null;
type Reading = { t: number; v: number };
type UsageSeries = { counter?: string; points: Reading[] };
export interface UsageSource {
  project: string;
  metric: string;
  label: string;
  values: Amount[];
}

export interface Breakdown {
  from: number;
  to: number;
  step: number;
  updatedAt: number;
  sources: UsageSource[];
}

export interface UsageGroup {
  id: string;
  name: string;
  color: string;
  sources: UsageSource[];
  values: Amount[];
  total: Amount;
}

// Older control nodes return hourly/daily bars alongside already bucketed
// interval series. Use those increments verbatim, never split a coarse total.
export function intervalBars(data: Breakdown, lines: (UsageSeries & {project:string; metric:string})[],
  from: number, to: number, minutes?: number): Breakdown {
  if (!minutes || data.step === minutes * 60) return data;
  const step = minutes * 60;
  const start = from - from % step;
  const byKey = new Map(lines.map(s => [s.project + ":" + s.metric,s]));
  const sources = data.sources.map(source => {
    const values = Array<Amount>(Math.floor((to-start)/step)+1).fill(null);
    const line = byKey.get(source.project + ":" + source.metric);
    for (const p of line?.points ?? []) {
      if (p.t < start || p.t > to) continue;
      const i = Math.floor((p.t-start)/step);
      values[i] = (values[i] ?? 0) + p.v;
    }
    return {...source, values};
  });
  return {...data, from, to, step, sources};
}

export function sum(values: Amount[]): Amount {
  return values.reduce<Amount>((n, v) => v === null ? n : (n ?? 0) + v, null);
}

// Use the original chart samples, independent of the coarser per-project bars.
// Collectors run at different times. A daily counter contributes its latest
// reading only within its Beijing day. Interval data must never carry over.
export function totalTrend(lines: UsageSeries[], data: Pick<Breakdown, "from" | "to">, minutes?: number): Reading[] {
  const step = (minutes || 0) * 60;
  const start = step ? data.from - data.from % step : data.from;
  const events = lines.flatMap(({points, counter}, id) =>
    (points ?? []).filter(p => p.t >= start && p.t <= data.to)
      .map(p => ({id, counter, t: step ? p.t - p.t % step : p.t, v: p.v}))
  ).sort((a, b) => a.t - b.t);
  const latest = new Map<number, number>();
  const ongoing = new Map<number, number>();
  const points: Reading[] = [];
  let day = -1;
  let interval = 0;
  for (const {id, counter, t, v} of events) {
    const d = Math.floor((t + 28800) / 86400);
    if (day !== d) {
      latest.clear();
      day = d;
    }
    const last = points[points.length-1];
    if (last?.t !== t) interval = 0;
    if (step || counter === "interval") interval += v;
    else if (counter === "total") ongoing.set(id, v);
    else latest.set(id, v);
    const total = interval + (sum([...latest.values()]) ?? 0) + (sum([...ongoing.values()]) ?? 0);
    if (last?.t === t) last.v = total;
    else points.push({ t, v: total });
  }
  return points;
}

// Keep the configured order (and colors) when projects change rank. Use the
// original window, not the calendar-day boundary used for the ranking buckets.
type ProjectSeries = UsageSeries & {project: string; color?: string};
export function projectTrends(lines: ProjectSeries[],
  window: Pick<Breakdown, "from" | "to">, minutes?: number, requests?: ProjectSeries[]) {
  const byProject = new Map<string, typeof lines>();
  const colors = new Map<string, string>();
  for (const {project, color} of lines) {
    if (!byProject.has(project)) byProject.set(project, []);
    if (color && !colors.has(project)) colors.set(project, color);
  }
  // The traffic series own the legend, even for projects without request data.
  for (const line of requests ?? lines) byProject.get(line.project)?.push(line);
  return Array.from(byProject, ([project, group]) => ({
    project,
    counter: group.length && group.every(s => s.counter === "daily") ? "daily" : undefined,
    color: colors.get(project),
    points: totalTrend(group, window, minutes),
  }));
}

// Group by the project reference. Labels are free text and can recur across projects.
export function groupUsage(sources: UsageSource[], names: Map<string, string>) {
  const groups = new Map<string, UsageGroup>();
  for (const source of sources) {
    const {project, label, values} = source;
    let group = groups.get(project);
    if (!group) {
      const index = groups.size;
      group = {
        id: project, name: names.get(project) || label,
        color: index < 10 ? `var(--stack-${index + 1})` : `hsl(${(index * 137.5) % 360} 60% 56%)`,
        sources: [], values: values.map(() => null), total: null,
      };
      groups.set(project, group);
    }
    group.sources.push(source);
    values.forEach((v, i) => {
      if (v !== null) group.values[i] = (group.values[i] ?? 0) + v;
    });
    group.total = sum(group.values);
  }
  return [...groups.values()].sort((a,b) => (b.total ?? -1) - (a.total ?? -1));
}

const units = ["B", "KB", "MB", "GB", "TB", "PB"];
const digits = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

export function usageAmount(value: Amount, unit: string) {
  if (value === null) return "—";
  let index = units.indexOf(unit);
  if (index >= 0) {
    while (value < 1 && index > 0) { value *= 1000; index--; }
    while (value >= 1000 && index < units.length - 1) { value /= 1000; index++; }
    unit = units[index];
  }
  const label = value > 0 && value < 0.01 ? "<0.01" : digits.format(value);
  return unit ? label + " " + unit : label;
}

export function usageShare(value: Amount, total: Amount) {
  if (value === null || !total) return "—";
  const pct = 100 * value / total;
  return pct > 0 && pct < 0.1 ? "<0.1%" : pct.toFixed(1) + "%";
}

export function bucketLabels(data: Breakdown, i: number) {
  const {from, to, step} = data;
  const t = (step === 86400 ? from : from - from % step) + i * step;
  const beijing = (time: number) => new Date((time + 28800) * 1000).toISOString();
  const day = beijing(t).slice(5,10).replace("-", "/");
  const time = (time: number) => beijing(time).slice(11,16);
  const range = time(Math.max(from,t)) + " – " + time(Math.min(t+step,to));
  return {
    tick: step === 86400 || to-from > 86400 ? day : time(t),
    detail: (step === 86400 ? day : day + " " + range) + (t+step > to ? " · 统计中" : ""),
  };
}
