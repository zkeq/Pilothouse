import { ChartSkeleton, MapSkeleton, RowsSkeleton } from "../components/Skeletons";
import { useEffect, useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, ChartSpline, Cpu, HardDrive, Maximize2, MemoryStick, Minimize2, Server } from "lucide-react";
import { api, get } from "../lib/api";
import { fmtNum, relTime } from "../lib/format";
import { healthInterval, healthStatus, projectPath, projectTraffic, systemResources, trafficSources, type HealthPulse, type ProjectPreview, type ProjectMap } from "../lib/systemHealth";
import { usageAmount } from "../lib/usageBreakdown";
import type { Collector, Overview, OverviewRow, Point, ServerInfo, Widget } from "../lib/types";
import { TopologyView } from "../components/Topology";
import { SERIES, TimeChart } from "../components/charts";
import { Lamp, StatusPill, toast } from "../components/ui";
import "../system-health.css";

type Pulse = {server:ServerInfo; samples:Collector[]; live?:HealthPulse};
type Data = ProjectPreview & {rows:OverviewRow[]; maps:(ProjectMap|undefined)[]};
const healthQuery={retry:false,refetchOnWindowFocus:false,staleTime:0} as const;

// Keep one clock for the whole wall. A slow probe should neither shift the
// next tick nor get cancelled by other data arriving through the event stream.
function useHealthClock() {
  const client=useQueryClient();
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    let timer:number|undefined;
    const tick=()=>{
      if (document.hidden) return;
      setNow(Date.now());
      void client.refetchQueries({queryKey:["health"],type:"active"},{cancelRefetch:false});
    };
    const pause=()=>window.clearInterval(timer);
    const resume=()=>{
      pause();
      if (!document.hidden) {
        tick();
        timer=window.setInterval(tick,healthInterval);
      }
    };
    if (!document.hidden) timer=window.setInterval(tick,healthInterval);
    document.addEventListener("visibilitychange",resume);
    return ()=>{
      pause();
      document.removeEventListener("visibilitychange",resume);
    };
  },[client]);
  return now;
}

const percent=(n?:number)=>n==null?"—":fmtNum(n,1).replace(/\.0$/,"")+"%";
const rate=(n?:number)=>n==null?"—":n>=1000?fmtNum(n/1000)+" Mbps":fmtNum(n)+" Kbps";

function ResourceMap({rows,maps,servers,samples,highlighted,preview}:Data & {servers:ServerInfo[];samples:Collector[]}) {
  const {resources,config,readings}=systemResources(rows,maps,samples);
  if (!resources.length) return <p className="wall-blank">暂无关联资源</p>;
  const projectNames=new Map(rows.map(({project})=>[project.id,project.name]));
  return <TopologyView resources={resources} config={config} servers={servers}
    collectors={rows.flatMap(row=>row.collectors ?? [])} samples={[...readings.values()]} wall={{projectNames,highlighted,preview}}/>;
}

const gauges=[["cpu_pct","CPU",Cpu,"var(--s1)"],["mem_pct","内存",MemoryStick,"var(--s2)"],["disk_pct","存储",HardDrive,"var(--s3)"]] as const;
function HostCard({s,fresh,offline}:{s:ServerInfo;fresh:boolean;offline:boolean}) {
  const v=s.monitor?.lastValues;
  return <Link to={"/servers/"+s.id} className="panel wall-card">
    <header><Server size={17}/><strong>{s.name || s.host}</strong><StatusPill status={s.status}/><ArrowUpRight size={16}/></header>
    <div className="wall-host-label"><span>{s.facts?.os || s.host}</span>
      {fresh && s.monitor ? <small><Lamp status="ok"/> LIVE</small> :
        <small>{offline?"缓存 · ":""}{s.monitor?.lastRun ? relTime(s.monitor.lastRun) : "尚无主机采样"}</small>}
    </div>
    {v && gauges.map(([field,label,Icon,color])=>{
      const value=v?.[field];
      const used=field==="mem_pct" ? v?.mem_used_mb : field==="disk_pct"?v?.disk_used_gb:undefined;
      const total=field==="mem_pct" ? v?.mem_total_mb : v?.disk_total_gb;
      const desc=used!=null && total!=null ? fmtNum(used)+" / "+fmtNum(total)+(field==="mem_pct"?" MB":" GB") : "";
      return <div className="wall-gauge" key={field} title={desc}><Icon size={14}/>{label}
        <span>{value!=null&&<i style={{background:color,width:Math.max(0,Math.min(value,100))+"%"}}/>}</span>
        <b>{percent(value)}</b></div>;
    })}
    {v && <footer>
      <span><ArrowDown size={14}/>入站 <b>{rate(v?.net_rx_kbps)}</b></span>
      <span><ArrowUp size={14}/>出站 <b>{rate(v?.net_tx_kbps)}</b></span>
    </footer>}
  </Link>;
}

function Traffic({rows,maps,board,highlighted,preview}:Data & {board:Widget[]}) {
  const needsDay=board.some(w=>w.type==="chart" && w.data?.breakdown && w.data.to-w.data.from!==86400);
  const day=useQuery({...healthQuery,queryKey:["health","traffic"],queryFn:()=>get<Widget[]>("/api/boards/overview?range=24h"),
    enabled:needsDay});
  const sources=trafficSources(needsDay?day.data??[]:board,rows,maps);
  const extra=sources.filter(s=>!s.points);
  const metrics=useQueries({queries:extra.map(({project,metric})=>({
    ...healthQuery,queryKey:["health","traffic",project,metric],
    queryFn:()=>get<Point[]>("/api/metrics?"+new URLSearchParams({project,metric,range:"24h",points:"86400"})),
  }))});
  extra.forEach((source,i)=>{source.points=metrics[i].data;});
  const to=Math.floor(Date.now()/1000);
  const lines=projectTraffic(sources,rows,to).map((line,i)=>({...line,
    color:SERIES[i] ?? "hsl("+((i*137.508)%360)+" 67% 60%)"}));
  const visible=highlighted && lines.some(line=>highlighted.includes(line.id) && line.points.length)
    ? lines.map(line=>highlighted.includes(line.id) ? line : {...line,color:"color-mix(in srgb,"+line.color+" 15%,transparent)"})
    : lines;
  const loading=metrics.some(q=>q.isLoading) || day.isLoading;
  const missing=metrics.some(q=>q.isError) || (needsDay&&day.isError);
  return <section className="panel wall-trend">
    <header><ChartSpline size={17}/><strong>项目流量趋势</strong><small>近 24 小时</small></header>
    {visible.some(line=>line.points.length) ?
      <TimeChart series={visible} kind="line" from={to-86400} to={to} height={192}
        formatValue={v=>usageAmount(v,"MB")} unit="MB" showLegend={false} bucketMinutes={60}/> :
      loading ? <ChartSkeleton height={192}/> : <p className="wall-blank">暂无流量采样</p>}
    <div className="wall-projects">
      {lines.map(line=><Link key={line.id} to={projectPath(line.id)} title={line.label+" · 查看项目详情"}
        data-related={highlighted?.includes(line.id)}
        onPointerEnter={e=>{if(e.pointerType!=="touch") preview([line.id]);}} onPointerLeave={()=>preview()}
        onFocus={()=>preview([line.id])} onBlur={()=>preview()}>
        <i style={{background:line.color}}/><span>{line.label}</span><b>{usageAmount(line.total,"MB")}</b>
      </Link>)}
    </div>
    {missing && <small>部分流量数据加载失败</small>}
  </section>;
}

function Fullscreen() {
  const [active,setActive]=useState(!!document.fullscreenElement);
  useLayoutEffect(()=>{
    const changed=()=>setActive(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange",changed);
    return ()=>document.removeEventListener("fullscreenchange",changed);
  },[]);
  if (!document.fullscreenEnabled) return null;
  return <button className="btn icon" title={active?"退出全屏":"全屏"} aria-label={active?"退出全屏":"全屏"} onClick={()=>{
    (active?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>toast("当前环境不支持全屏","error"));
  }}>{active?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</button>;
}

export default function SystemHealth() {
  const [highlighted,preview]=useState<string[]>();
  const now=useHealthClock();
  const overview=useQuery({...healthQuery,queryKey:["health","overview"],queryFn:()=>get<Overview>("/api/overview")});
  const servers=useQuery({...healthQuery,queryKey:["health","servers"],queryFn:()=>get<ServerInfo[]>("/api/servers")});
  const rows=overview.data?.projects ?? [];
  const focus={rows,highlighted,preview};
  const list=servers.data ?? [];
  const topology=useQueries({queries:rows.map(({project})=>({
    ...healthQuery,queryKey:["health","topology",project.id],
    queryFn:()=>get<ProjectMap>("/api/projects/"+encodeURIComponent(project.id)+"/topology"),
  }))});
  const pulses=useQueries({queries:list.map(s=>({
    ...healthQuery,queryKey:["health","live",s.id],
    queryFn:async ({signal}:{signal:AbortSignal})=>{
      const path="/api/servers/"+encodeURIComponent(s.id);
      try {
        const result=await api<Pulse>("POST",path+"/live",{},signal);
        if (result.live && result.server.id===s.id) return result;
      } catch (error) { if (signal.aborted) throw error; }
      return api<Pulse>("GET",path,undefined,signal);
    },
  }))});
  const hosts=list.map((s,i)=>pulses[i].data?.server ?? s);
  const maps=topology.map(q=>q.data);
  const samples=pulses.flatMap(q=>q.data?.samples??[]);
  const error=overview.error || servers.error;
  const status=healthStatus(pulses,now);
  const label=error || overview.isPaused || servers.isPaused ? "连接中断" :
    overview.isLoading || servers.isLoading ? "采集中" : status.label;
  const seconds=healthInterval/1000;
  return <div className="wall">
    <section className="wall-map" aria-label="全局资源架构图">
      <div className="wall-tools">
        <Link to="/" aria-label="返回总控台"><ArrowLeft size={16}/>系统健康总览</Link>
        <div className="project-live" data-live={label==="LIVE"}
          title={`每 ${seconds} 秒刷新，服务器与容器已更新 ${status.fresh}/${status.total} 个采集器。流量趋势读取已记录的数据。`}>
          <span/>{label==="LIVE"?"实时":label}
          {status.latest>0 && <time>{new Date(status.latest).toLocaleTimeString("zh-CN",{hour12:false})}</time>}
        </div>
        {topology.some(q=>q.isError)&&<small>部分连线按上游关系显示</small>}
        <Fullscreen/>
      </div>
      {overview.data && servers.data ? <ResourceMap {...focus} maps={maps} servers={hosts} samples={samples}/> :
        error ? <div className="notice error">{error.message}</div> : <MapSkeleton/>}
    </section>
    <aside aria-label="服务器和资源流量">
      {servers.isLoading && <div className="panel"><RowsSkeleton count={3}/></div>}
      {hosts.map((s,i)=>{
        const p=pulses[i];
        const state=healthStatus([p],now);
        return <HostCard key={s.id} s={s} fresh={state.label==="LIVE"} offline={state.label==="连接中断" || state.label==="定时采集"}/>;
      })}
      {overview.data && <Traffic board={overview.data.board ?? []} {...focus} maps={maps}/>}
    </aside>
  </div>;
}
