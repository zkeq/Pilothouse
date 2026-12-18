import React, { Component, ReactNode, useMemo } from "react";
import { transform } from "sucrase";
import { Sparkline, TimeChart, Gauge, HourBars } from "./charts";
import { groupUsage, sum, totalTrend, type Breakdown } from "../lib/usageBreakdown";
import { fmtNum } from "../lib/format";

import { createRoot } from "react-dom/client";

// Standalone frame entry point. Never import this module into the parent app.
const { code, page, data, theme, title, unit, height } = JSON.parse(document.getElementById("payload")!.textContent!);
document.body.style.color = theme.text;
Object.entries({...theme, "panel-3":theme.panel3,"text-2":theme.text2}).forEach(([k,v])=>{
  if(typeof v==="string") document.documentElement.style.setProperty("--"+k,v);
});
theme.series.forEach((c:string,i:number)=>document.documentElement.style.setProperty("--s"+(i+1),c));
const report = (error = "") => parent.postMessage({ type: "widget-result", error }, "*");
window.addEventListener("error",e => report(e.message));
function Ready() {
  React.useEffect(() => report(), []);
  return null;
}

function chartLines() {
  if (data.inputs?.length) return data.inputs;
  if (Array.isArray(data.series)) return data.series;
  if (data.series) return Object.entries(data.series).map(([label,points])=>({label,metric:label,points}));
  return data.spark ? [{label:title,points:data.spark}] : [];
}
const lines = chartLines();
function buckets(b?:Breakdown) {
  if (!b?.sources?.length) return {groups:[],total:undefined,trend:undefined};
  const start = b.step===86400 ? b.from : b.from - b.from % b.step;
  const grouped=groupUsage(b.sources,new Map());
  const points=(values:(number|null)[])=>values.flatMap((v,i)=>v===null ? [] : [{t:start+i*b.step,v}]);
  const groups=grouped.map(g=>({project:g.id,label:g.name,points:points(g.values)}));
  const totals=grouped[0].values.map((_,i)=>sum(grouped.map(g=>g.values[i])));
  const trend={label:data.usageCurve==="cumulative"?"累计总量":"分时合计",points:totalTrend(lines,b,data.usageBucketMinutes)};
  return {groups,total:{label:"合计",points:points(totals)},trend};
}
const usage=buckets(data.inputs?.length ? undefined : data.breakdown);

class Boundary extends Component<{ children: ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  componentDidCatch(e: Error) { report(e.message); }
  static getDerivedStateFromError(e: Error) {
    return { err: e.message };
  }
  render() {
    if (this.state.err) return <div className="notice error">组件运行出错：{this.state.err}</div>;
    return this.props.children;
  }
}

function WidgetFrame() {
  const [snapshot,setSnapshot]=React.useState(page?null:data);
  React.useEffect(()=>{
    if(!page)return;
    const channel=new MessageChannel();
    channel.port1.onmessage=e=>setSnapshot(e.data);
    parent.postMessage({type:"board-ready"},"*",[channel.port2]);
    return ()=>channel.port1.close();
  },[]);
  const compiled = useMemo(() => {
    try {
      const js = transform(code + "\n;return typeof Widget === 'function' ? Widget : null;", {
        transforms: ["jsx", "typescript"],
        jsxRuntime: "classic",
        production: true,
      }).code;
      // eslint-disable-next-line no-new-func
      const factory = new Function("React", js);
      const Comp = factory(React);
      if (typeof Comp !== "function") return { error: "代码中没有找到 function Widget({ ctx })" };
      return { Comp: Comp as React.ComponentType<{ ctx: any }> };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [code]);

  const ctx = useMemo(
    () => ({
      title, unit:unit || "", height, widget:snapshot, lines, usage,
      metric: (name: string) => data?.metrics?.[name] ?? lines.find((s:any)=>s.metric===name)?.points?.at(-1)?.v,
      series: (name: string) => data?.series?.[name] ?? lines.find((s:any)=>s.metric===name)?.points ?? [],
      data: data?.data,
      tasks: snapshot?.tasks ?? [],
      fmt: (n: number, d?: number) => fmtNum(n, d),
      Sparkline, TimeChart, Gauge, HourBars,
      theme,
    }),
    [snapshot],
  );

  React.useEffect(() => { if ("error" in compiled) report(compiled.error); },[compiled]);
  if ("error" in compiled) return <div className="notice error">组件编译失败：{compiled.error}</div>;
  if(page&&!snapshot)return null;
  const { Comp } = compiled;
  return (
    <Boundary>
      <Comp ctx={ctx} /><Ready />
    </Boundary>
  );
}

const root = document.getElementById("root")!;
createRoot(root).render(<WidgetFrame />);
const measure = () => {
  if (root.scrollHeight) parent.postMessage({ type: "widget-height", height: root.scrollHeight }, "*");
};
new ResizeObserver(measure).observe(root);
window.addEventListener("load", measure);
