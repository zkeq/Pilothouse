import {lazy, Suspense, useState, type CSSProperties, type PointerEvent, type ReactNode} from "react";
import {useQuery} from "@tanstack/react-query";
import {Activity, Network, Server, ScrollText, RotateCw} from "lucide-react";
import {TimeChart, Sparkline, type ChartSeries} from "../components/charts";
import {TopologyView} from "../components/Topology";
import {TaskList} from "../components/TaskBoard";
import type {BoardDesign, CardStyle, Section} from "./Boards";
import {Lamp,Logo,Toaster} from "../components/ui";
import {ThemeSwitch} from "../components/ThemeSwitch";
import {FieldsSkeleton} from "../components/Skeletons";
import {BoardContentSkeleton, PublicBoardSkeleton} from "../components/BoardSkeletons";
import {serviceDayState, type ServiceDay} from "../lib/serviceDay";
import {statusLabel, relTime} from "../lib/format";
import type {TopologyConfig} from "../lib/architecture";
import type {Collector, Point, Resource, ServerInfo, Task} from "../lib/types";
import "./boards.css";

type Service=Collector & {days?:ServiceDay[];duration?:number};
const CustomWidget=lazy(()=>import("../components/CustomWidget"));
type Card={id:string;style?:CardStyle;title:string;unit:string;type:string;value?:number;spark?:Point[];series?:ChartSeries[]};
type View={design?:BoardDesign;title:string;at:string;services:Service[];servers:ServerInfo[];graph?:{resources:Resource[];config?:TopologyConfig};cards:Card[];tasks:boolean;logs:Task[]};
const clock=(s:string)=>new Date(s).toLocaleString("zh-CN",{hour12:false});
const format=(n?:number)=>n==null?"—":n.toLocaleString("zh-CN",{maximumFractionDigits:2});

async function read(token:string,signal:AbortSignal):Promise<View>{
  if(token.startsWith("demo_"))return (await import("../lib/demo")).demoRequest("POST","/api/public/status",{token});
  if(!/^sb_[0-9a-f]{48}$/.test(token))throw Error("分享链接无效");
  const response=await fetch("/api/public/status",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",mode:"same-origin",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",body:JSON.stringify({token}),signal});
  if(!response.ok)throw Error(response.status===404?"看板不存在或已停止分享":"读取失败，请检查网络或代理配置");
  return response.json();
}

function ServiceRow({service:s,today}:{service:Service;today:number}){
  const [hovered,setHovered]=useState(false);
  const [inspect,setInspect]=useState<number|null>(null);
  const showTransient=hovered||inspect!==null;
  const history=new Map((s.days||[]).map(d=>[d.day,d]));
  const first=today-89;
  const selected=inspect??today;
  const current=history.get(selected);
  const date=new Date(selected*86400000).toISOString().slice(0,10);
  const label=date+(current?" · 正常 "+current.ok+" / 警告 "+current.warn+" / 异常 "+current.down:" · 暂无采样");
  const select=(day:number)=>setInspect(Math.max(first,Math.min(today,day)));
  const point=(e:PointerEvent<HTMLDivElement>)=>{
    const {left,width}=e.currentTarget.getBoundingClientRect();
    select(first+Math.floor((e.clientX-left)*90/width));
  };
  let ok=0,total=0;
  const bars=Array.from({length:90},(_,i)=>{
    const day=first+i;
    const sample=history.get(day);
    if(sample){ok+=sample.ok;total+=sample.ok+sample.warn+sample.down}
    return <i key={day} data-state={serviceDayState(sample,showTransient)} data-selected={inspect===day||undefined}/>;
  });
  return <div className="service-line"
    onPointerEnter={e=>{if(e.pointerType!=="touch")setHovered(true)}}
    onPointerLeave={()=>setHovered(false)} onPointerCancel={()=>setHovered(false)}>
    <div className="row"><Lamp status={s.status}/><strong className="grow">{s.name}</strong><small>{statusLabel[s.status]||"未知"}</small>{s.lastRun&&<small className="muted">{relTime(s.lastRun)}</small>}</div>
    <div className="service-strip" role="slider" tabIndex={0} aria-label={s.name+" 近 90 天采样记录"}
      aria-valuemin={1} aria-valuemax={90} aria-valuenow={selected-first+1} aria-valuetext={label}
      onPointerDown={e=>{e.currentTarget.focus({preventScroll:true});point(e)}} onPointerMove={point}
      onPointerLeave={e=>{if(e.pointerType!=="touch")setInspect(null)}} onPointerCancel={()=>setInspect(null)}
      onBlur={()=>setInspect(null)} onFocus={()=>setInspect(prev=>prev??today)}
      onKeyDown={e=>{
        switch(e.key){
          case "ArrowLeft": case "ArrowDown": select(selected-1);break;
          case "ArrowRight": case "ArrowUp": select(selected+1);break;
          case "Home": select(first);break;
          case "End": select(today);break;
          case "Escape": setInspect(null);break;
          default:return;
        }
        e.preventDefault();
      }}>{bars}</div>
    <div className="service-note">{inspect!==null
      ? <span data-state={serviceDayState(current,true)}>{label}</span>
      : <><span>89 天前</span><span>{total?"正常采样率 "+(ok*100/total).toFixed(2)+"% · "+format(total)+" 次":"等待采样"}</span><span>今天</span></>}</div>
  </div>
}

function Host({server:s}:{server:ServerInfo}){
  const v=s.monitor?.lastValues;
  return <section className="panel board-box">
    <h2><Server size={17}/>{s.name}<small className="muted">{s.host}</small><span className="grow"/><Lamp status={s.status}/>{statusLabel[s.status]}</h2>
    <div className="host-vitals">{[["CPU","cpu_pct"],["内存","mem_pct"],["磁盘","disk_pct"]].map(([label,key])=>{
      const n=v?.[key];
      return <div key={key}><div className="row">{label}<strong>{format(n)}{n!=null?"%":""}</strong></div>
        <div className="bar-track"><i style={{width:Math.max(0,Math.min(100,n??0))+"%"}}/></div>
        <small className="muted">{key==="mem_pct" && v?.mem_total_mb ? format(v.mem_used_mb)+" / "+format(v.mem_total_mb)+" MB":key==="disk_pct" && v?.disk_total_gb?"共 "+format(v.disk_total_gb)+" GB":s.monitor?.lastRun?relTime(s.monitor.lastRun):"暂无采样"}</small>
      </div>
    })}</div>
  </section>
}

function MetricCard({card,index,at,columns}:{card:Card;index:number;at:string;columns?:number}){
  const {style={},...data}=card;
  const title=style.title||card.title;
  const chart=card.type==="chart";
  const color=style.color||"var(--s"+(index%4+1)+")";
  const series=(card.series||[]).map((line,i)=>i===0&&style.color?{...line,color}:line);
  const [error,setError]=useState("");
  const layout={"--span":Math.min(style.span||1,columns||(chart?2:5))} as CSSProperties;
  return <section className="panel board-box" style={layout} data-span={style.span}>
    {chart?<h2>{title}<small className="muted">近 24 小时</small></h2>:<span>{title}</span>}
    {style.code&&!error?<Suspense fallback={<FieldsSkeleton/>}>
      <CustomWidget code={style.code} data={data} title={title} unit={card.unit} height={style.height} onResult={setError}/>
    </Suspense>:chart?
      <TimeChart series={series} kind={style.kind} height={style.height} unit={card.unit} from={Date.parse(at)/1000-86400} to={Date.parse(at)/1000}/>:
      <><div><strong style={{color:style.color}}>{format(card.value)}</strong> {card.unit}</div>{!!card.spark?.length&&<Sparkline points={card.spark} height={style.height||33} color={color}/>}</>}
  </section>
}

const labels={metrics:"核心指标",tasks:"业务任务",services:"服务可用性",servers:"服务器状态",architecture:"项目架构",charts:"监控趋势"};
const defaults=Object.keys(labels) as Section[];

export default function PublicBoard({token}:{token:string}){
  const [failed,setFailed]=useState("");
  const result=useQuery({queryKey:["status",token],queryFn:({signal})=>read(token,signal),refetchInterval:30000,retry:false,gcTime:0});
  const d=result.data;
  if(result.isError)return <main className="public-board"><p>{result.error.message}</p><button className="btn" onClick={()=>result.refetch()}>重新加载</button></main>;
  if(!d)return <PublicBoardSkeleton/>;
  const today=Math.floor((Date.parse(d.at)+28800000)/86400000);
  const cards=d.cards.filter(c=>c.type!=="chart");
  const charts=d.cards.filter(c=>c.type==="chart");
  const design=d.design||{};
  const order=[...new Set([...(design.order||[]),...defaults])];
  const options=design.sections||{};
  const metricColumns=options.metrics?.columns||Math.min(5,cards.length||1);
  const title=(k:Section)=>options[k]?.title||labels[k];
  const px=(n?:number)=>n?n+"px":undefined;
  const style={"--board-width":px(design.width),"--board-gap":px(design.gap),"--r":px(design.radius),
    "--board-accent":design.accent,"--board-light":design.background,"--board-dark":design.darkBackground} as CSSProperties;
  const parts:Record<Section,ReactNode>={
    metrics:cards.length>0&&<>{options.metrics?.title&&<h2>{title("metrics")}</h2>}
      <div className="board-numbers">{cards.map((card,i)=><MetricCard key={i+":"+card.id+":"+card.style?.code} card={card} index={i} at={d.at} columns={metricColumns}/>)}</div></>,
    tasks:d.tasks&&<>
      <h2><ScrollText size={18}/>{title("tasks")}<small className="muted">最近 {d.logs.length} 条</small></h2>
      <div className="task-board"><TaskList tasks={d.logs} empty={<div className="panel board-box muted">尚无上报任务</div>}/></div></>,
    services:d.services.length>0&&<div className="panel board-box">
      <h2><Activity size={18}/>{title("services")}<small className="muted">近 90 天 · 北京时间</small></h2>
      <div className="service-grid">{d.services.map((s,i)=><ServiceRow service={s} today={today} key={i}/>)}</div>
      <div className="service-key">{["正常","有警告","有异常","未采样"].map((x,i)=><span key={x}><i data-state={["ok","warn","down","unknown"][i]}/>{x}</span>)}
        <span>悬停服务行或点按历史条，查看每日 1–3 次的短暂波动</span>
      </div>
    </div>,
    servers:d.servers.length>0&&<>{options.servers?.title&&<h2>{title("servers")}</h2>}
      <div className="board-servers">{d.servers.map(s=><Host key={s.id} server={s}/>)}</div></>,
    architecture:d.graph&&<div className="panel board-box">
      <h2><Network size={17}/>{title("architecture")}</h2>
      <div className="architecture-body"><TopologyView readOnly resources={d.graph.resources} collectors={d.services} config={d.graph.config||undefined} servers={d.servers} samples={d.services}/></div>
    </div>,
    charts:charts.length>0&&<><h2><Activity size={18}/>{title("charts")}</h2>
      <div className="board-plots">{charts.map((card,i)=><MetricCard key={i+":"+card.title} card={card} index={i} at={d.at} columns={options.charts?.columns}/>)}</div></>
  };
  const custom=design.code?.trim();
  const useCustom=custom && failed!==custom;
  const visible=useCustom?[]:order.filter(k=>parts[k]);
  return <main className="public-board" style={style}>
    <Toaster/>
    <header className="board-top"><div>
      <a href="/" className="board-brand"><Logo size={35}/>Pilothouse</a>
      <span className="board-crumb">项目看板</span>
      <nav aria-label="看板区块">{visible.map(k=><button key={k} onClick={()=>document.getElementById("board-"+k)?.scrollIntoView()}>{title(k)}</button>)}</nav>
      <div className="row"><button className="btn icon" disabled={result.isFetching} aria-label="刷新看板" onClick={()=>result.refetch()}><RotateCw size={16} className={result.isFetching?"spin":""}/></button><ThemeSwitch/></div>
    </div></header>
    <div className="board-wrap">
      <div className="board-head"><h1>{d.title}</h1><span className="muted">{token.startsWith("demo_")?"演示数据 · ":""}{clock(d.at)} 更新 · 每 30 秒刷新</span></div>
      {useCustom&&<Suspense fallback={<BoardContentSkeleton/>}>
        <CustomWidget page code={custom} title={d.title}
          data={{title:d.title,at:d.at,cards:d.cards.map(({style,...card})=>card),services:d.services,servers:d.servers,graph:d.graph,logs:d.logs,tasks:d.logs}}
          onResult={message=>{if(message)setFailed(custom)}}/>
      </Suspense>}
      {custom&&!useCustom&&<div className="notice error">自定义看板运行失败，已切换到默认布局。</div>}
      {visible.map(k=><section className="board-section" id={"board-"+k} key={k} data-columns={options[k]?.columns||undefined}
        style={{"--columns":k==="metrics"?metricColumns:options[k]?.columns||undefined,"--section-color":options[k]?.color} as CSSProperties}>{parts[k]}</section>)}
    </div>
  </main>;
}
