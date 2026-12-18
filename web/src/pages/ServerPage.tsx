import { ServerSkeleton } from "../components/Skeletons";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, ArrowLeft, ChevronRight, FolderKanban, Network } from "lucide-react";
import { get } from "../lib/api";
import { mergeProjectGraphs, type TopologyConfig } from "../lib/architecture";
import type { Collector, CollectorBrief, Resource, ServerInfo, Status } from "../lib/types";
import { MonitorHistory } from "../components/MonitorHistory";
import { LiveIndicator } from "../components/LiveIndicator";
import { TopologyView } from "../components/Topology";
import { StatusPill } from "../components/ui";
import { Monitor } from "./Servers";
import "../server-page.css";

type ServerProject = {
  id:string; name:string; status:Status; openAlerts:number;
  resources:Resource[]; collectors:CollectorBrief[]; topology?:TopologyConfig;
};
type Dashboard = { server:ServerInfo; projects:ServerProject[]; samples:Collector[] };

export default function ServerPage() {
  const {id}=useParams();
  const [project,setProject]=useState("");
  const [monitor,setMonitor]=useState(false);
  const qc=useQueryClient();
  const {data,isLoading,refetch}=useQuery({
    queryKey:["servers",id],queryFn:()=>get<Dashboard>("/api/servers/"+id),
    refetchInterval:()=>qc.getQueryData(["live-server",id]) ? false : 30000,
  });
  const back=<Link className="host-back" to="/servers"><ArrowLeft size={14}/>服务器</Link>;
  if(isLoading)return <ServerSkeleton/>;
  if(!data?.server)return <>{back}<button className="btn" onClick={()=>refetch()}>服务器详情读取失败，重试</button></>;
  const {server:s,projects,samples}=data;
  const focus=projects.find(p=>p.id===project);
  const visible=focus?[focus]:projects;
  const {resources,config}=mergeProjectGraphs(s.id,visible);
  const facts=s.facts;
  const info=[s.authType==="local"?"Pilothouse 所在主机":s.host, facts?.os, facts?.cpus && facts.cpus+" 核",facts?.memMb && (Number(facts.memMb)/1024).toFixed(1)+" GB"].filter(Boolean);
  return <div className="host-page">
    <div className="host-nav">{back}<LiveIndicator key={s.id} id={s.id} scope="server"/></div>
    <header className="page-head">
      <div>
        <div className="row wrap"><h1>{s.name}</h1><StatusPill status={s.status}/></div>
        <div className="muted">{info.join(" · ")}</div>
      </div>
      {!s.monitor && <button className="btn" onClick={()=>setMonitor(true)}>添加健康采集</button>}
    </header>
    {s.lastError && <div className="notice error">{s.lastError}</div>}
    <div className="host-layout">
      <section className="panel">
        <div className="dash-title"><h2><Network/>服务器架构</h2>
          {projects.length>1 && <select className="input" aria-label="筛选项目架构" value={focus?.id||""} onChange={e=>setProject(e.target.value)}>
            <option value="">全部项目</option>
            {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>}
        </div>
        <div className="host-map">
          {resources.length ? <TopologyView key={s.id+":"+project} resources={resources} config={config}
            collectors={visible.flatMap(p=>p.collectors)} samples={samples}
            onServer projectId={focus?.id}/> :
            <p className="muted">暂无架构节点。在项目的「链路与资源」中关联这台服务器后，这里会自动汇总。</p>}
        </div>
      </section>
      <section className="panel">
        <div className="dash-title"><h2><FolderKanban/>关联项目 <small className="muted">{projects.length}</small></h2></div>
        <div className="host-projects">
          {projects.length===0 && <p className="muted">暂无关联项目</p>}
          {projects.map(p=><Link key={p.id} to={"/projects/"+p.id}>
            <div><strong>{p.name}</strong><small>{p.resources.length} 个本机资源 · {p.openAlerts} 条未处理告警</small></div>
            <StatusPill status={p.status}/><ChevronRight size={14}/>
          </Link>)}
        </div>
      </section>
    </div>
    <section className="panel host-health">
      <div className="dash-title"><h2><Activity/>运行监控</h2></div>
      {s.monitor ? <MonitorHistory key={s.monitor.id} id={s.monitor.id}/> : <p className="muted">添加服务器健康采集后可查看资源用量、历史曲线和采集日志。</p>}
    </section>
    {monitor && <Monitor s={s} onClose={()=>{setMonitor(false);void refetch()}}/>}
  </div>;
}
