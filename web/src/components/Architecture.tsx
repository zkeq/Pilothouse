import { CdnUsage } from "./CdnUsage";
import { MonitorHistory } from "./MonitorHistory";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useQueries } from "@tanstack/react-query";
import { ExternalLink, Waypoints } from "lucide-react";
import { trafficPoints, type Graph, type TopologyConfig } from "../lib/architecture";
import { boardRanges, rangeHours } from "../lib/boardRange";
import { useBoardRange, useInvalidate, useServers } from "../lib/queries";
import { get, patch, post } from "../lib/api";
import { fmtNum, relTime, statusLabel, providerLabel, usageCurveLabel } from "../lib/format";
import type { CollectorBrief, Point, Resource } from "../lib/types";
import { Lamp, Modal, toast } from "./ui";
import { TimeChart } from "./charts";
import "../architecture.css";

export function ResourceInfo({r,graph,collectors,close,projectId}:{projectId?:string;r:Resource;graph:Graph;collectors:CollectorBrief[];close:()=>void}) {
  const {data:servers} = useServers();
  const [serverId,setServerId]=useState(r.serverId || "");
  const [saving,setSaving]=useState(false);
  const invalidate=useInvalidate();
  const save=async()=>{
    setSaving(true);
    try{
      await patch("/api/resources/"+r.id,{serverId});
      invalidate("project","overview","servers");
      close();
    }catch(e){toast((e as Error).message,"error")}
    finally{setSaving(false)}
  };
  const sampler=collectors.find(c=>c.resourceId===r.id && (c.type==="docker"||c.type==="server"));
  const domain = r.meta?.domain_id?.replace(/^cdnd_/,"");
  const consoleUrl = r.provider==="dogecloud" && domain && /^\d+$/.test(domain)
    ? "https://console.dogecloud.com/cdn/domain?domainId=cdnd_"+domain : undefined;
  const cdn = r.kind==="cdn" && !!projectId;
  return createPortal(<Modal wide={!!sampler || cdn} title={r.name} onClose={close}>
    <div className="arch-info">
      {cdn && <CdnUsage project={projectId!} resource={r.id} provider={providerLabel[r.provider] || r.provider || "CDN"}/>}
      {sampler && <MonitorHistory id={sampler.id}/>}
      {r.kind!=="cdn" && r.kind!=="domain" && r.kind!=="origin" && <div>
        <small>所属服务器{r.projectIds.length>1 && " · 同步到共享此资源的所有项目"}</small>
        <div className="row">
          <select aria-label="所属服务器" className="input grow" value={serverId} onChange={e=>setServerId(e.target.value)}>
            <option value="">未指定</option>
            {(servers??[]).map(s=><option key={s.id} value={s.id}>{s.name || s.host}</option>)}
          </select>
          <button className="btn sm" disabled={saving||serverId===(r.serverId||"")} onClick={save}>保存</button>
        </div>
      </div>}
      {r.container && r.serverId && projectId && !collectors.some(c=>c.resourceId===r.id&&c.type==="docker") && <button disabled={saving} className="btn sm" onClick={async()=>{
        setSaving(true);
        try {
          await post("/api/projects/"+projectId+"/resources/"+r.id+"/monitor");
          invalidate("project","overview","servers");
          close();
        }catch(e){toast((e as Error).message,"error")}
        finally{setSaving(false)}
      }}>采集容器 CPU 和内存</button>}
      {r.endpoint && <div><small>地址</small>{r.endpoint}</div>}
      {r.container && <div><small>容器</small>{r.container}</div>}
      {r.meta?.source && <div><small>回源</small>{r.meta.source}</div>}
      {consoleUrl && <a className="btn sm" target="_blank" rel="noreferrer" href={consoleUrl}>多吉云域名管理 <ExternalLink size={13}/></a>}
      {graph.edges.filter(e=>e.from===r.id||e.to===r.id).map(e=><div key={e.from+e.to}>
        <small>{e.label || "依赖"}</small>{graph.nodes.get(e.to)?.name} → {graph.nodes.get(e.from)?.name}
      </div>)}
      {collectors.filter(c=>c.resourceId===r.id).map(c=><div key={c.id}>
        <small><Lamp status={c.status}/> {c.name} · {relTime(c.lastRun)}</small>{c.message || statusLabel[c.status]}
      </div>)}
    </div>
  </Modal>, document.body);
}

type TrafficCurve = {from?:number; to?:number; usageBucketMinutes?: number; mode: "interval" | "cumulative"; points: Point[]; total?: number};

export function ProjectTraffic({config,project}:{config:TopologyConfig;project:string}) {
  const range = useBoardRange();
  const hasTraffic=config.groups.some(g=>g.traffic_metric);
  const hasRequests=config.groups.some(g=>g.requests_metric);
  const [showRequests,setRequests]=useState(false);
  const requests=hasRequests && (showRequests || !hasTraffic);
  const key=requests?"requests_metric":"traffic_metric";
  const groups=config.groups.filter(g=>g[key]);
  const unit=requests?"次":config.traffic_unit||"MB";
  const daily=!!config.daily_totals;
  const queries=useQueries({queries:groups.map(g=>({
    queryKey:["project",project,"traffic",g[key],daily,range],
    queryFn:()=>get<Point[] | TrafficCurve>("/api/metrics?"+new URLSearchParams({project,metric:g[key]!,range,points:"400",display:daily?"daily":"raw"})),
    refetchInterval:60000, staleTime:30000,
  }))});
  if(!groups.length)return null;
  const series=groups.map((g,i): TrafficCurve & {label:string}=>{
    const data=queries[i].data;
    if(data && !Array.isArray(data)) return {label:g.name,...data};
    const points=trafficPoints(data||[],daily,Date.now()/1000);
    return {label:g.name,points,total:points[points.length-1]?.v,mode:"cumulative"};
  });
  const to=series[0]?.to ?? Math.floor(Date.now()/1000);
  const from=series[0]?.from ?? to-rangeHours(range)*3600;
  const interval=daily && series.some(s=>s.mode==="interval");
  const bucketMinutes=series.find(s=>s.mode==="interval")?.usageBucketMinutes;
  return <section className="panel arch-traffic">
    <div className="dash-title"><h2><Waypoints/>{groups.length===1?groups[0].name:"项目"}{requests?"请求量":"流量"}</h2>
      {hasTraffic && hasRequests && <div className="arch-switch">
        <button aria-pressed={!requests} onClick={()=>setRequests(false)}>流量</button>
        <button aria-pressed={requests} onClick={()=>setRequests(true)}>请求数</button>
      </div>}
    </div>
    <div className="arch-series">
      <span>{daily?"今日累计 · UTC+8":"近 "+boardRanges[range]}</span>
      {series.map((s,i)=><strong key={s.label}>{series.length>1?s.label+" ":""}{queries[i].isError?"读取失败":s.total!=null?fmtNum(s.total,requests?0:2)+" "+unit:queries[i].isLoading?"加载中…":"暂无采样"}</strong>)}
      {daily && <span className="curve-mode">{usageCurveLabel(interval?"interval":"cumulative",bucketMinutes)}{!interval && rangeHours(range)>=24 && " · 每日零点重置"}</span>}
    </div>
    {interval && series.every(s=>!s.points.length) && <small className="muted">等待下一次采样计算增量</small>}
    {series.some(s=>s.points.length>0) && <TimeChart kind="area" from={from} to={to} bucketMinutes={bucketMinutes} series={series} height={158} unit={unit} decimals={requests?0:2}/>}
  </section>;
}
