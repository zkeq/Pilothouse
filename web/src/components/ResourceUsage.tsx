import { ResourceSkeleton } from "./Skeletons";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartArea, ExternalLink, RefreshCw, Settings2, X } from "lucide-react";
import { api, get, patch } from "../lib/api";
import { fmtNum } from "../lib/format";
import { useInvalidate } from "../lib/queries";
import type { Point, Resource, ResourceMetric } from "../lib/types";
import { TimeChart } from "./charts";
import { toast } from "./ui";
import "./cdn-usage.css";

type Usage = {
  title?: string;
  metrics?: ResourceMetric[];
  start: number;
  end: number;
  step?: number;
  fetchedAt: number;
  area: string;
  range: string;
  ranges: string[];
  console?: string;
  series: Record<string, { value: number | null; points: Point[] }>;
};
const periods:Record<string,string> = {today:"今日",yesterday:"昨日","1h":"1 小时","6h":"6 小时","24h":"24 小时","7d":"7 天","30d":"30 天"};
const aggs:Record<string,string> = {last:"最新",max:"最大",min:"最小",avg:"平均",sum:"合计",delta:"变化量"};
const colors = [1,4,2,3,5,6,7,8];
const color = (i:number) => "var(--s"+colors[i%colors.length]+")";

function scale(unit: string, value: number) {
  if (unit!=="B" && unit!=="bps") return {divisor:1,unit,digits:["次","个","人","张"].includes(unit)?0:2};
  const base=unit==="B"?1024:1000;
  let i=0;
  while(i<4 && value>=base**(i+1)) i++;
  return {divisor:base**i,unit:["","K","M","G","T"][i]+unit,digits:i?2:0};
}
function summary(unit: string, value?: number|null) {
  if(value==null)return "—";
  const s=scale(unit,value);
  return fmtNum(value/s.divisor,s.digits)+(s.unit==="%"?"":" ")+s.unit;
}
function beijing(t:number) { return new Date((t+28800)*1000).toISOString().slice(5,16).replace("T"," "); }

type Props={compact?:boolean;project:string;resource:Resource;provider:string};
function DetailEditor({resource,project,done}:{resource:Resource;project:string;done:()=>void}) {
  const [rows,setRows]=useState<ResourceMetric[]>(resource.detail?.metrics??[]);
  const [title,setTitle]=useState(resource.detail?.title??"");
  const [saving,setSaving]=useState(false);
  const {data=[],error}=useQuery({queryKey:["metrics",project],queryFn:()=>get<string[]>("/api/metrics?project="+project)});
  const change=(i:number,values:Partial<ResourceMetric>)=>setRows(rows.map((r,j)=>i===j?{...r,...values}:r));
  const save=async()=>{
    setSaving(true);
    try{
      const detail=rows.length?{title,metrics:rows}:{};
      await patch("/api/resources/"+resource.id,{detail});
      done();
    }catch(e){toast((e as Error).message,"error")}
    finally{setSaving(false)}
  };
  return <div className="usage-edit">
    <input className="input" aria-label="详情标题" value={title} placeholder="资源趋势" onChange={e=>setTitle(e.target.value)}/>
    <small>选择项目已采集的指标。移除全部指标后保存可恢复自动展示。{resource.projectIds.length>1?"此配置适用于该资源关联的全部项目。":""}</small>
    {error&&<small role="alert">{error.message}</small>}
    {rows.map((r,i)=><div className="usage-edit-row" key={i}>
      <select className="input" aria-label="指标" value={r.metric} onChange={e=>change(i,{metric:e.target.value})}>
        <option value="">选择指标</option>
        {Array.from(new Set([...(r.metric?[r.metric]:[]),...(data??[])])).map(m=><option key={m} value={m} disabled={rows.some((o,j)=>j!==i&&o.metric===m)}>{m}</option>)}
      </select>
      <input className="input" aria-label="指标名称" placeholder="名称" value={r.label} onChange={e=>change(i,{label:e.target.value})}/>
      <input className="input" aria-label="单位" placeholder="单位" value={r.unit} onChange={e=>change(i,{unit:e.target.value})}/>
      <select className="input" aria-label="汇总方式" value={r.agg||"last"} onChange={e=>change(i,{agg:e.target.value})}>
        {Object.entries(aggs).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <button className="btn sm ghost" aria-label="移除指标" onClick={()=>setRows(rows.filter((_,j)=>i!==j))}><X size={13}/></button>
    </div>)}
    <div className="row">
      <button className="btn sm" disabled={rows.length>=16} onClick={()=>setRows([...rows,{metric:"",unit:"",label:"",agg:"last"}])}>添加指标</button>
      <button className="btn primary sm" disabled={saving||rows.some(r=>!r.metric)} onClick={save}>保存详情</button>
    </div>
  </div>;
}

export function ResourceUsage({project,resource,provider,compact}:Props) {
  const [selected,select]=useState("");
  const [{period,available},choose]=useState<{period:string;available:string[]}>({period:"",available:[]});
  const [edit,setEdit]=useState(false);
  const invalidate=useInvalidate();
  const {data,error,isFetching,refetch}=useQuery({
    queryKey:["resource-usage",project,resource.id,period,resource.detail],
    queryFn:({signal})=>api<Usage>("GET","/api/projects/"+project+"/resources/"+resource.id+"/usage?range="+period,undefined,signal),
    retry:false,gcTime:0,refetchOnMount:"always",refetchInterval:300000,
  });
  const metrics=data?.metrics??[];
  const index=Math.max(0,metrics.findIndex(m=>m.metric===selected));
  const active=metrics[index];
  const points=data?.series?.[active?.metric]?.points??[];
  const {divisor,unit,digits}=scale(active?.unit||"",Math.max(0,...points.map(p=>p.v)));
  const step=data?.step;
  const multi=(data?.end??0)-(data?.start??0)>86400;
  const calendarDay=data?.range==="today"||data?.range==="yesterday";
  const tick=(t:number)=>multi?beijing(t).slice(0,5):calendarDay&&t===data?.end?"24:00":beijing(t).slice(-5);
  const granularity=step===3600?"每小时":step?"每 "+step/60+" 分钟":"项目采样";
  const title=data?.title||((periods[data?.range||period]||"")+"用量");
  const ranges=data?.ranges??available;
  const switcher=ranges.length>1&&<div className="period" role="group" aria-label="用量时间范围">
    {ranges.map(k=><button key={k} type="button" aria-pressed={(data?.range||period)===k}
      onClick={()=>{if (k!==(data?.range||period)) choose({period:k,available:ranges})}}>{periods[k]||k}</button>)}
  </div>;
  return <>
    {!data&&switcher&&<div className="cdn-head">{switcher}</div>}
    {error&&<div role="alert" className="notice error">{error.message} <button className="btn sm" onClick={()=>refetch()}>重试</button></div>}
    {!error&&!data&&<ResourceSkeleton compact={compact}/>}
    {data&&active&&<section className="cdn-usage" aria-label={title} aria-busy={isFetching}>
      <div className="cdn-head">
        <div>
          <h3><ChartArea size={17}/>{title}</h3>
          <small>{[provider,"北京时间",granularity,data.area?(data.area==="oversea"?"境外":"境内"):""].filter(Boolean).join(" · ")}</small>
        </div>
        {switcher}
        <button type="button" className="btn sm ghost" aria-label="刷新用量" disabled={isFetching} onClick={()=>refetch()}>
          <RefreshCw size={13} className={isFetching?"spin":""}/>{isFetching?"查询中":beijing(data.fetchedAt).slice(-5)+" 更新"}
        </button>
      </div>
      <div className="cdn-metrics" role="group" aria-label="选择用量曲线">
        {metrics.map((m,i)=><button key={m.metric} aria-pressed={i===index} onClick={()=>select(m.metric)} style={{borderBottomColor:i===index?color(i):undefined}}>
          <span><i style={{background:color(i)}}/>{m.label||m.metric}</span>
          <strong>{summary(m.unit,data.series[m.metric]?.value)}</strong>
        </button>)}
      </div>
      {points.length?<TimeChart key={active.metric+data.range} height={194} from={data.start} to={data.end}
        timeLabel={tick} tooltipTime={t=>beijing(t)+(step?" – "+beijing(t+step).slice(-5):"")}
        series={[{label:active.label||active.metric,color:color(index),points:points.map(p=>({t:p.t,v:p.v/divisor}))}]}
        unit={unit} decimals={digits} showAxisUnit/>:<div className="cdn-empty">该时段暂无完整数据</div>}
      {step&&<small>按域名直接查询 · 近期数据可能有延迟</small>}
      {data.console&&<a className="btn sm ghost" target="_blank" rel="noreferrer" href={data.console}>管理控制台 <ExternalLink size={13}/></a>}
    </section>}
    <button className="btn sm ghost" onClick={()=>setEdit(!edit)}><Settings2 size={13}/>{edit?"取消配置":"配置详情"}</button>
    {edit&&<DetailEditor resource={resource} project={project} done={()=>{choose({period:"",available:[]});select("");setEdit(false);invalidate("resource-usage","project","overview","servers")}}/>}
  </>;
}
