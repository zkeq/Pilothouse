import { MonitorSkeleton } from "./Skeletons";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Clock3 } from "lucide-react";
import { get } from "../lib/api";
import { fmtNum, relTime } from "../lib/format";
import type { Point, ServerMonitor, Status } from "../lib/types";
import { Modal, StatusPill } from "./ui";
import { TimeChart } from "./charts";
import { NodeUsage, ServerUsage } from "./Usage";

type History = ServerMonitor & {
  host:string; name:string; project:string; container?:string; type:"docker"|"server";
  status:Status;
  series: Record<string, Point[]>;
  logs: {at:string;status:Status;message:string;durationMs:number}[];
};

export function MonitorHistory({id}:{id:string}) {
  const [range,setRange]=useState("24h");
  const [metric,setMetric]=useState("memory");
  const [limit,setLimit]=useState(12);
  const {data, isError, isLoading, refetch}=useQuery({
    queryKey:["monitor-history",id,range],
    queryFn:()=>get<History>("/api/collectors/"+id+"/history?range="+range),
    refetchInterval:60000,
  });
  if (isLoading) return <MonitorSkeleton/>;
  if (isError || !data) return <button type="button" className="btn sm" onClick={()=>refetch()}>监控历史读取失败，重试</button>;
  const isHost=data.type==="server";
  const all=[
    {id:"memory",name:"内存",key:isHost?"mem_used_mb":"mem_mb",unit:"MB",color:"var(--s2)"},
    {id:"cpu",name:"CPU",key:"cpu_pct",unit:"%",color:"var(--s1)"},
    ...(isHost?[{id:"disk",name:"总存储",key:"disk_pct",unit:"%",color:"var(--s3)"}]:[]),
    {id:"net",name:isHost?"网络":"累计流量",key:isHost?"net_rx_kbps":"net_rx_mb_total",unit:isHost?"kbps":"MB",color:"var(--s6)"},
  ];
  const view=all.find(m=>m.id===metric) || all[0];
  const network=metric==="net";
  const series=[{label:network?"入站":view.name,points:data.series[view.key]??[],color:view.color}];
  if(network)series.push({label:"出站",points:data.series[view.key.replace("_rx_","_tx_")]??[],color:"var(--s4)"});
  const v=data.lastValues;
  return <div className="monitor-detail">
    <div className="monitor-meta"><StatusPill status={data.status}/><span>{[data.host,data.project,data.container].filter(Boolean).join(" · ")}</span>
      <small className="muted">{relTime(data.lastRun)}采样</small>
    </div>
    {!isHost && data.lastData?.matchedContainer && <div className="monitor-meta">
      <small className="muted">本次匹配</small><span>{data.lastData.matchedContainer}</span>
    </div>}
    {isHost ? <ServerUsage monitor={data} projectNames={{[data.projectId]:data.project}} compact/> :
      <div><NodeUsage values={v}/>
        <div className="monitor-quick">
          <span>内存 {fmtNum(v?.mem_mb)} MB</span>
          <span>运行 {fmtNum(v?.uptime_h)} 小时</span>
          <span>进程 {fmtNum(v?.pids)}</span>
          <span>重启 {fmtNum(v?.restarts)} 次</span>
        </div>
      </div>}
    <section>
      <div className="monitor-controls">
        <div className="arch-switch">{all.map(m=><button key={m.id} aria-pressed={metric===m.id} onClick={()=>setMetric(m.id)}>{m.name}</button>)}</div>
        <div className="arch-switch">{["1h","24h","7d"].map(t=><button key={t} aria-pressed={range===t} onClick={()=>{setRange(t);setLimit(12)}}>{t}</button>)}</div>
      </div>
      <div className="monitor-quick">{series.map((s,i)=>{
        const current=v?.[i===0 ? view.key : view.key.replace("_rx_","_tx_")];
        return <span key={s.label}>当前{s.label} {current!=null ? fmtNum(current)+" "+view.unit : "暂无读数"}</span>;
      })}</div>
      <TimeChart series={series} kind="line" height={168} unit={view.unit} decimals={1}/>
    </section>
    <section>
      <div className="monitor-caption"><Clock3 size={14}/>采集日志 <small>最近 {data.logs.length} 条</small></div>
      {data.logs.length===0 && <small className="muted">所选时间内暂无采集记录</small>}
      {data.logs.slice(0,limit).map(row=><div className="probe-log" key={row.at}>
        <time dateTime={row.at}>{new Date(row.at).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false})}</time>
        <StatusPill status={row.status}/><small>{row.durationMs} ms</small>
        <span>{row.message}</span>
      </div>)}
      {data.logs.length>limit && <button className="btn sm" onClick={()=>setLimit(n=>n+12)}>加载更早的记录</button>}
    </section>
  </div>;
}

export function MonitorDialog({target,close}:{target:{id:string;name:string};close:()=>void}) {
  return createPortal(<Modal wide title={target.name} onClose={close}>
    <MonitorHistory key={target.id} id={target.id}/>
  </Modal>,document.body);
}
