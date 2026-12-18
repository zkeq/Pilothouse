import { ChartSkeleton } from "./Skeletons";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cpu, HardDrive, MemoryStick, Server } from "lucide-react";
import type { Point, ServerInfo, ServerMonitor } from "../lib/types";
import { get } from "../lib/api";
import { fmtNum, relTime } from "../lib/format";
import { TimeChart } from "./charts";

const percent = (v?:number) => v==null ? "—" : fmtNum(v,1).replace(/\.0$/,"")+"%";
const gb = (v:number) => fmtNum(v, v < 1 ? 2 : 1);

function Bar({value,label}:{value:number;label:string}) {
  return <span className="usage-track" aria-label={label} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,value)} aria-valuetext={percent(value)}>
    <span style={{minWidth:value>0?2:0,width:Math.max(0,Math.min(100,value))+"%"}}/>
  </span>;
}

type Values = Record<string,number> | null | undefined;
function TinyMeter({name,value,text}:{name:string;value?:number;text?:string}) {
  return <span className="tiny-meter" data-metric={name} title={name+" "+percent(value)}>
    <span>{name} <b>{text || percent(value)}</b></span>
    {value!=null && <Bar value={value} label={name}/>}
  </span>;
}

export function NodeUsage({values}:{values:Values}) {
  if(values?.cpu_pct==null && values?.mem_pct==null && values?.mem_mb==null) return <small className="muted">未采集</small>;
  const mb=values.mem_mb;
  return <div className="tiny-stats">
    <TinyMeter name="CPU" value={values.cpu_pct}/>
    <TinyMeter name="内存" value={values.mem_pct} text={mb==null?undefined:mb>=1024?gb(mb/1024)+" GB":fmtNum(mb,mb<10?1:0)+" MB"}/>
  </div>;
}

export function HostUsage({server,usage}:{server?:ServerInfo;usage?:ServerMonitor|null}) {
  const v=usage?.lastValues;
  const label=server?.name || server?.host || "服务器";
  return <div className="host-info">
    <div className="host-name" title={label}><Server size={12}/><span>{label}</span></div>
    {v?.mem_pct!=null ? <div className="tiny-stats">
      <TinyMeter name="CPU" value={v.cpu_pct}/>
      <TinyMeter name="内存" value={v.mem_pct}/>
      <span className="tiny-meter" data-metric="存储">
        <span>存储 <b>{percent(v.disk_pct)}</b></span>
        <DiskBars monitor={usage!}/>
      </span>
    </div> : <span className="muted">未采集</span>}
  </div>;
}

function DiskBars({monitor}:{monitor:ServerMonitor}) {
  const disks=monitor.lastData?.disks || [];
  const total=monitor.lastValues?.disk_pct;
  return <span className="disk-bars">
    {disks.length ? disks.map(d=><span key={d.mount} className="host-disk" title={[d.device,d.mount,percent(d.pct)].filter(Boolean).join(" · ")}>
      <Bar value={d.pct} label={d.mount+" 使用率"}/>
    </span>) : total!=null && <Bar value={total} label="总存储使用率"/>}
  </span>;
}

function CpuHistory({monitor:m}:{monitor:ServerMonitor}) {
  const [range,setRange]=useState("24h");
  const metric=m.metricPrefix+"cpu_pct";
  const {data,isLoading,isError}=useQuery({
    queryKey:["cpu-history",m.projectId,m.id,metric,range],
    queryFn:()=>get<Point[]>("/api/metrics?"+new URLSearchParams({project:m.projectId,metric,range,points:"288"})),
    refetchInterval:60_000,
  });
  return <div className="cpu-history">
    <div className="usage-caption">
      <span><Cpu size={14}/> CPU 历史 <strong>{percent(m.lastValues?.cpu_pct)}</strong></span>
      <div className="arch-switch">
        {["1h","24h","7d"].map(r=><button key={r} aria-pressed={range===r} onClick={()=>setRange(r)}>{r}</button>)}
      </div>
    </div>
    {data?.length ? <TimeChart series={[{label:"CPU",points:data}]} unit="%" decimals={1} height={90}/> :
      isLoading ? <ChartSkeleton height={90}/> : <small className="muted">{isError?"历史数据加载失败":"等待首次 CPU 采样"}</small>}
    <small className="muted">当前读数 {relTime(m.lastRun)} · 历史每 {m.interval%60===0 ? m.interval/60+" 分钟" : m.interval+" 秒"}记录一次</small>
  </div>;
}

export function ServerUsage({monitor:m,projectNames,compact}:{monitor:ServerMonitor;projectNames:Record<string,string>;compact?:boolean}) {
  const v=m.lastValues;
  const disks=m.lastData?.disks || [];
  const mem=v?.mem_pct;
  const used=v?.disk_used_gb ?? ((v?.disk_total_gb??0)-(v?.disk_free_gb??0));
  return <div className="server-usage">
    <div className="memory-usage">
      <div className="usage-caption">
        <span><MemoryStick size={15}/>内存 <strong>{percent(mem)}</strong></span>
        {v?.mem_used_mb!=null && <span>{gb(v.mem_used_mb/1024)} / {gb(v.mem_total_mb/1024)} GB</span>}
      </div>
      {mem!=null ? <Bar value={mem} label="内存使用率"/> : <small className="muted">暂无内存采样</small>}
    </div>
    <div className="disk-usage">
      <div className="usage-caption">
        <span><HardDrive size={15}/>总存储 <strong>{percent(v?.disk_pct)}</strong></span>
        {v?.disk_total_gb!=null && <span>{gb(used)} / {gb(v.disk_total_gb)} GB</span>}
      </div>
      {(!compact || !disks.length) && <DiskBars monitor={m}/>}
      {compact && disks.map(d=><div className="disk-row" key={(d.device||"")+d.mount}>
        <div className="usage-caption">
          <span className="mono">{d.mount}</span>
          <span>{gb(d.usedGb)} / {gb(d.totalGb)} GB <strong>{percent(d.pct)}</strong></span>
        </div>
        <Bar label={d.mount+" 使用率"} value={d.pct}/>
        <div className="disk-label">
          <span>{[d.device,d.mount==="/" && "系统盘",d.roles?.includes("runtime") && "Docker 存储"].filter(Boolean).join(" · ")}</span>
          {d.volumes?.length ? <span>数据卷 · {d.volumes.join("、")}</span> :
           d.roles?.includes("volume") && <span>{projectNames[m.projectId] || "项目"} · 数据卷</span>}
          {d.directories?.length ? <span>部署目录 · {d.directories.join("、")}</span> : null}
        </div>
      </div>)}
    </div>
    {!compact && <CpuHistory monitor={m}/> }
  </div>;
}
