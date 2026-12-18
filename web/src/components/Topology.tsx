import { MonitorDialog } from "./MonitorHistory";
import { HostUsage, NodeUsage } from "./Usage";
import { ResourceInfo } from "./Architecture";
import { buildGraph, layoutGraph, projectGraph, type DiagramLayout, type TopologyConfig } from "../lib/architecture";
import { projectMembers, projectPath, type ProjectPreview } from "../lib/systemHealth";
import { layoutHealthGraph } from "../lib/healthLayout";
import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Box, Cloud, Container, Database, Globe, HardDrive, Layers, Monitor, Server, Workflow } from "lucide-react";
import type { Collector, ServerInfo, CollectorBrief, Resource } from "../lib/types";
import { kindLabel, providerLabel, statusLabel } from "../lib/format";
import { useProject } from "../lib/queries";
import { Lamp, Modal } from "./ui";

export function KindIcon({ kind, size = 13 }: { kind: string; size?: number }) {
  const p = { size, strokeWidth: 1.8 };
  switch (kind) {
    case "frontend":
      return <Monitor {...p} />;
    case "backend":
      return <Workflow {...p} />;
    case "cdn":
      return <Cloud {...p} />;
    case "server":
      return <Server {...p} />;
    case "container":
      return <Container {...p} />;
    case "database":
      return <Database {...p} />;
    case "domain":
      return <Globe {...p} />;
    case "storage":
      return <HardDrive {...p} />;
    case "queue":
      return <Layers {...p} />;
  }
  return <Box {...p} />;
}

/** Orders resources into request chains following `upstream` links. */
export function buildChains(resources: Resource[]): Resource[][] {
  const byId = new Map(resources.map((r) => [r.id, r]));
  const referenced = new Set(resources.map((r) => r.upstream).filter(Boolean) as string[]);
  const used = new Set<string>();
  const chains: Resource[][] = [];
  const order = ["domain", "cdn", "frontend", "backend", "container", "database", "queue", "storage", "server", "other"];
  const heads = resources.filter((r) => !referenced.has(r.id)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  for (const h of heads) {
    if (used.has(h.id)) continue;
    const chain: Resource[] = [];
    let cur: Resource | undefined = h;
    while (cur && !used.has(cur.id)) {
      chain.push(cur);
      used.add(cur.id);
      cur = cur.upstream ? byId.get(cur.upstream) : undefined;
    }
    chains.push(chain);
  }
  for (const r of resources) if (!used.has(r.id)) chains.push([r]);
  // multi-node chains first
  return chains.sort((a, b) => b.length - a.length);
}

function nodeStatus(r: Resource, collectors: CollectorBrief[]) {
  const mine = collectors.filter((c) => c.resourceId === r.id);
  if (!mine.length) return undefined;
  if (mine.some((c) => c.status === "down")) return "down";
  if (mine.some((c) => c.status === "warn")) return "warn";
  if (mine.every((c) => c.status === "ok")) return "ok";
  return "unknown";
}

/** Compact chain used in home lanes. */
export function ChainLine({ resources, collectors, max = 5 }: { resources: Resource[]; collectors: CollectorBrief[]; max?: number }) {
  const chains = buildChains(resources);
  const main = chains[0] ?? [];
  const rest = resources.length - Math.min(max, main.length);
  if (!resources.length) return <span className="muted" style={{ fontSize: 12 }}>未关联资源</span>;
  return (
    <div className="chain">
      {main.slice(0, max).map((r, i) => {
        const st = nodeStatus(r, collectors);
        return (
          <Fragment key={r.id}>
            {i > 0 && <span className="arrow">→</span>}
            <span className="node" title={`${kindLabel[r.kind] ?? r.kind} · ${r.name}`}>
              {st ? <Lamp status={st} /> : <KindIcon kind={r.kind} size={11} />}
              {providerLabel[r.provider] ?? (r.provider || kindLabel[r.kind])}
              {r.kind === "container" ? " · " + (r.container || r.name) : ""}
            </span>
          </Fragment>
        );
      })}
      {rest > 0 && <span className="muted" style={{ marginLeft: 4 }}>+{rest}</span>}
    </div>
  );
}

type DiagramProps={resources:Resource[]; collectors:CollectorBrief[]; servers?:ServerInfo[]; samples?:Collector[]; projectId?:string; onServer?:boolean;
  wall?:ProjectPreview & {projectNames:Map<string,string>;fit:boolean}};
function Architecture({resources, collectors, config,servers=[],samples=[],projectId,onServer,wall}: DiagramProps & {config:TopologyConfig}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width,setWidth] = useState(0);
  const [availableHeight,setAvailableHeight] = useState(0);
  const globalView=!!wall;
  const [id,setId] = useState("");
  const [target,setTarget]=useState<{id:string;name:string}|null>(null);
  const marker = useId().replace(/:/g,"");
  const graph = buildGraph(resources,config);
  const selected = graph.nodes.get(id);
  const projects=wall?.highlighted;
  const members=projects?.length ? projectMembers(graph,projects) : undefined;
  const linked=(e:{from:string;to:string})=>members && members.has(e.from) && members.has(e.to);
  useLayoutEffect(()=>{
    const el=ref.current!;
    const measure=()=>{
      setWidth(Math.max(0,el.clientWidth-(globalView?12:6)));
      if (globalView) setAvailableHeight(window.innerWidth>1080 ? Math.max(0,el.clientHeight-12) : 0);
    };
    const ro=new ResizeObserver(measure);
    measure();
    ro.observe(el);
    return ()=>ro.disconnect();
  },[globalView]);
  const hosts=servers.map(server=>{
    const usage=samples.find(c=>c.enabled&&c.type==="server"&&c.config?.serverId===server.id) || server.monitor;
    return {server,usage};
  });
  const diskCount=Math.max(0,...hosts.map(h=>h.usage?.lastData?.disks?.length||0));
  const layout:DiagramLayout=globalView ? layoutHealthGraph(graph,availableHeight?width:880,availableHeight||850,diskCount) :
    layoutGraph(graph,width,diskCount,onServer);
  const {canvas,height,nodeWidth,nodeHeight,positions,arrows,frames}=layout;
  const zoom=wall?.fit && width && availableHeight ? Math.min(1,width/canvas,availableHeight/height) : 1;
  return <div className="topo-scroll" ref={ref}>
    {width > 0 && canvas*zoom > width + 6 && <small className="topo-drag-hint">左右滑动查看完整架构</small>}
    {!positions.size ? <span className="muted">架构中的资源已移除</span> :
    <div className="topo-graph" style={{width:canvas,height,zoom:globalView?zoom:undefined}}>
      {layout.headings?.map(h=><div className="wall-layer" key={h.name} style={{left:h.x,width:nodeWidth}}>{h.name}</div>)}
      {frames.map(f=>{
        if (f.provider && f.kind) return <div key={f.serverId} className="host-frame"
          style={{left:f.x,top:f.y,width:f.width,height:f.height}}>
          <div className="host-name wall-provider"><KindIcon kind={f.kind}/>
            <span>{providerLabel[f.provider] || f.provider} · {kindLabel[f.kind] || f.kind}</span></div>
        </div>;
        const {server,usage}=hosts.find(h=>h.server.id===f.serverId) || {};
        const show=()=>{if(usage) setTarget({name:server?.name || "服务器详情",id:usage.id})};
        return <div className={f.cut?"host-frame wall-stepped":"host-frame"} role={usage?"button":undefined} tabIndex={usage?0:undefined} onClick={show}
          onKeyDown={e=>{if(usage && (e.key==="Enter"||e.key===" ")){e.preventDefault();show()}}} key={f.serverId+"-"+f.x+"-"+f.y} style={{left:f.x,top:f.y,width:f.width,height:f.height}}>
          {f.cut && <svg width={f.width} height={f.height} aria-hidden="true">
            <path d={`M13 1 H${f.width-13} q12 0 12 12 V${f.height-13} q0 12 -12 12 H${f.cut.x+13} q-12 0 -12 -12 V${f.cut.y+11} q0 -12 -12 -12 H13 Q1 ${f.cut.y-1} 1 ${f.cut.y-13} V13 Q1 1 13 1Z`}/>
          </svg>}
          <HostUsage server={server} usage={usage}/>
        </div>;
      })}
      <svg className="topo-wires" width={canvas} height={height} aria-hidden="true">
        <defs><marker id={marker} markerWidth="6" markerHeight="8" refX="6" refY="4" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0 0L6 4L0 8Z" fill="currentColor"/>
        </marker>
        {members && <marker id={marker+"-active"} markerWidth="7" markerHeight="8" refX="7" refY="4" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0 0L7 4L0 8Z" fill="var(--s1)"/>
        </marker>}
        </defs>
        {(members?[...arrows].sort((a,b)=>Number(linked(a))-Number(linked(b))):arrows).map(e=><path key={e.from+"-"+e.to} fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="5 4" d={e.d} markerEnd={"url(#"+marker+(linked(e)?"-active":"")+")"}
          data-linked={linked(e)}>
          <title>{e.label}</title>
        </path>)}
      </svg>
      {[...positions.values()].map(({r,x,y,cardHeight:packedHeight})=>{
        const kind=r.container && r.kind!=="database" ? "container" : r.kind;
        const sample=samples.find(c=>c.enabled&&c.type==="docker"&&c.resourceId===r.id&&c.config?.serverId===r.serverId);
        const st=globalView && sample?.lastStatus || nodeStatus(r,collectors);
        const withUsage=globalView ? !!r.container || kind==="container" || !!sample : !!r.container||kind==="database";
        const cardHeight=packedHeight ?? (withUsage ? nodeHeight : Math.min(nodeHeight,nodeWidth<140?98:86));
        const endpoint=r.endpoint?.replace(/^https?:\/\//,"").replace(/\/$/,"");
        const name=r.kind==="cdn" && endpoint || r.name;
        const port=endpoint?.match(/:(\d+)$/)?.[1];
        const location = nodeWidth<145 && port ? ":"+port : endpoint;
        const owner=wall ? r.projectIds.map(id=>wall.projectNames.get(id)).join(" / ") :
          onServer ? config.groups.filter(g=>g.resource_ids.includes(r.id)).map(g=>g.name).join(" / ") : "";
        const detail=[owner || providerLabel[r.provider] || r.provider,r.kind!=="cdn" && location].filter(Boolean).join(" · ");
        const neighbors=globalView ? graph.edges.flatMap(e=>e.from===r.id?[e.to]:e.to===r.id?[e.from]:[]) : [];
        const related=neighbors.map(key=>graph.nodes.get(key)?.name).join("、");
        const destination=wall && r.projectIds.length===1 ? projectPath(r.projectIds[0]) : undefined;
        const props={
          className:"topo-node",
          style:{left:x,top:packedHeight?y:y+(nodeHeight-cardHeight)/2,width:nodeWidth,height:cardHeight},
          "data-compact":nodeWidth<140,"data-related":members?.has(r.id),
          title:[r.name,r.endpoint,related && "关联资源 "+related,wall && (destination?"查看项目详情":"选择要查看的项目")].filter(Boolean).join(" · "),
          onPointerEnter:wall ? (e:React.PointerEvent)=>{if(e.pointerType!=="touch") wall.preview(r.projectIds);} : undefined,
          onPointerLeave:wall ? ()=>wall.preview() : undefined,
          onFocus:wall ? ()=>wall.preview(r.projectIds) : undefined,
          onBlur:wall ? ()=>wall.preview() : undefined,
        };
        const content=<>
          <div className="row" style={{justifyContent:"space-between"}}>
            <span className="topo-kind row" style={{gap:5}}>
              <KindIcon kind={kind} size={11}/>{kind==="origin"?"回源":kindLabel[kind]??kind}
            </span>
            {st && <span className="row" aria-label={statusLabel[st]} title={statusLabel[st]}><Lamp status={st}/></span>}
          </div>
          <div className="topo-name">{kind==="cdn"?name.split(".").map((part,i)=><Fragment key={i}>{i>0 && <>.<wbr/></>}{part}</Fragment>):name}</div>
          {detail && <div className="muted topo-caption">{detail}</div>}
          {withUsage && <NodeUsage values={sample?.lastValues}/>}
        </>;
        if (destination) return <Link key={r.id} {...props} to={destination}>{content}</Link>;
        return <div key={r.id} {...props} role="button" tabIndex={0} aria-haspopup={wall?"dialog":undefined}
          onClick={()=>setId(r.id)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setId(r.id)}}}>
          {content}
        </div>;
      })}
    </div>}

    {target && <MonitorDialog target={target} close={()=>setTarget(null)}/>}
    {selected && (wall ? <Modal title={"选择所属项目 · "+selected.name} onClose={()=>{setId("");wall.preview();}}>
      <div className="stack">{selected.projectIds.map(pid=>
        <Link key={pid} className="btn" to={projectPath(pid)}>{wall.projectNames.get(pid) || pid} ↗</Link>)}</div>
    </Modal> : <ResourceInfo projectId={projectId} r={selected} graph={graph} collectors={collectors} close={()=>setId("")}/>)}
  </div>;
}

export function TopologyView({ resources, collectors, config, ...extra }: DiagramProps & {config?:TopologyConfig}) {
  if (config) return <Architecture {...extra} resources={resources} collectors={collectors} config={config} />;
  const links = resources.flatMap(r=>r.upstream ? [{from:r.id,to:r.upstream}] : []);
  if (resources.some(r=>r.serverId || r.kind==="cdn") || new Set(links.map(e=>e.to)).size < links.length) {
    const groups=[{name:"项目",resource_ids:resources.map(r=>r.id)}];
    return <Architecture {...extra} resources={resources} collectors={collectors} config={{groups,links}}/>;
  }
  const chains = buildChains(resources);
  if (!resources.length) return <div className="muted" style={{ fontSize: 12.5 }}>还没有关联资源。在 Agent 中描述你的部署方式，例如“前端在 EdgeOne，后端是 hk-api-1 上的 api 容器”。</div>;
  return (
    <div className="topology-map">
      {chains.map((chain, ci) => (
        <div className={chain.length === 1 ? "topology isolated" : "topology"} key={ci}>
          {chain.map((r, i) => {
            const st = nodeStatus(r, collectors);
            return (
              <Fragment key={r.id}>
                {i > 0 && <div className="topo-link" />}
                <div className="topo-node" title={[r.name,r.endpoint].filter(Boolean).join(" · ")}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <span className="topo-kind row" style={{ gap: 5 }}>
                      <KindIcon kind={r.kind} size={11} />
                      {kindLabel[r.kind] ?? r.kind}
                    </span>
                    {st && <Lamp status={st} />}
                  </div>
                  <div style={{ fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</div>
                  <div className="muted" style={{ fontSize: 11.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {providerLabel[r.provider] ?? r.provider}
                    {r.endpoint ? " · " + r.endpoint.replace(/^https?:\/\//, "") : ""}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function Topology({ projectId }: { projectId: string }) {
  const { data } = useProject(projectId);
  if (!data) return <div className="skel" style={{ height: 70 }} />;
  return <TopologyView servers={data.servers} samples={data.collectors} projectId={projectId} config={projectGraph(data.board)} resources={data.summary.resources} collectors={data.summary.collectors} />;
}
