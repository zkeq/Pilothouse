import type { Collector, OverviewRow, Point, Resource, Widget } from "./types";
import type { Breakdown } from "./usageBreakdown";
import type { Graph, TopologyConfig } from "./architecture";

export const healthInterval=15_000;
export type HealthPulse={fresh:number;total:number;lastRun:string};
type PulseQuery={
  data?:{live?:HealthPulse};
  dataUpdatedAt:number;
  isError:boolean;
  isPaused:boolean;
};

// Do not treat a successful fallback GET or a cached response as a live sample.
export function healthStatus(queries:PulseQuery[],now:number) {
  let total=0, fresh=0, latest=0, fallback=0, failed=0, loading=0;
  for (const q of queries) {
    if (q.isError || q.isPaused || (q.data && now-q.dataUpdatedAt>2*healthInterval)) { failed++; continue; }
    if (!q.data) { loading++; continue; }
    const live=q.data.live;
    if (!live) { fallback++; continue; }
    total+=live.total;
    fresh+=live.fresh;
    if (live.total) latest=Math.max(latest,Date.parse(live.lastRun)||0);
  }
  // A pulse counts probes younger than 12s, a shorter window than this page's 15s tick.
  const recent = latest>0 && Math.abs(now-latest)<=2*healthInterval;
  const label=failed ? (fresh?"部分中断":"连接中断") : fresh || recent ? "LIVE" :
    loading ? "采集中" : fallback ? "定时采集" : !total ? "无主动采集" : "等待采样";
  return {label,latest,fresh,total};
}

export type ProjectMap = {
  topology?: TopologyConfig;
  collectors?: {resource_id?:string;server_id?:string;type:string;enabled:boolean}[];
};

export type ProjectPreview = {highlighted?:string[]; preview:(ids?:string[])=>void};

export function projectPath(id:string) {
  return "/projects/"+encodeURIComponent(id);
}

// Membership, not reachability, determines the hover preview. A shared
// database is included without expanding to the projects that also use it.
export function projectMembers(graph:Graph,projects:string[]) {
  const ids=new Set(projects);
  const members=new Set<string>();
  for (const r of graph.nodes.values()) {
    if (r.projectIds?.some(id=>ids.has(id))) members.add(r.id);
  }
  return members;
}

function hostname(value?:string) {
  if (!value) return "";
  try {
    const url = new URL(value.includes("://") ? value : "https://"+value.replace(/^\/\//,""));
    return url.hostname.toLowerCase().replace(/\.$/,"");
  } catch { return ""; }
}

// Some older boards saved the public hostname and its bucket as two
// resources without an edge. Only infer an origin within that project.
function storageTarget(entry:Resource,list:Resource[],projectName:string) {
  const stores=list.filter(r=>r.kind==="storage");
  if (!stores.length) return;
  const meta=entry.meta;
  const id=meta?.storage_id || meta?.storageId || meta?.origin_id;
  const selected=stores.find(r=>r.id===id);
  if (selected) return selected;
  const source=hostname(meta?.source || meta?.origin || meta?.cname || meta?.target);
  const domain=hostname(entry.endpoint || entry.name);
  const matches=stores.filter(r=>{
    const m=r.meta;
    const host=hostname(r.endpoint);
    const aliases=[m?.domain,m?.customDomain,m?.custom_domain,m?.domains].flatMap(v=>v?.split(/[\s,;]+/) ?? []);
    const bucket=m?.bucket || m?.bucketName || m?.bucket_name;
    return !!(domain && (domain===host || aliases.some(a=>hostname(a)===domain))) ||
      !!(source && (source===host || source.split(".")[0]===bucket?.toLowerCase()));
  });
  if (matches.length===1) return matches[0];
  // A standalone domain + bucket project also identifies a unique pair.
  if (stores.length===1 && list.length===2 && domain && hostname(projectName)===domain) return stores[0];
}

// Legacy project boards have no saved topology. Use the same origin matching
// as the overview without overriding an explicit upstream or a reverse link.
export function legacyProjectLinks(list:Resource[],projectName:string):TopologyConfig["links"] {
  return list.flatMap(r=>{
    if (r.upstream) return [{from:r.id,to:r.upstream}];
    if (!["domain","cdn","origin"].includes(r.kind)) return [];
    const target=storageTarget(r,list,projectName);
    return target && target.upstream!==r.id ? [{from:r.id,to:target.id}] : [];
  });
}

export function systemResources(rows:OverviewRow[], maps:(ProjectMap|undefined)[], samples:Collector[]) {
  const bindings = new Map<string, Set<string>>();
  function bind(resource?:string, server?:string) {
    if (!resource || !server) return;
    const ids = bindings.get(resource) ?? new Set();
    ids.add(server);
    bindings.set(resource,ids);
  }
  for (const sample of samples) if (sample.enabled && sample.type==="docker") bind(sample.resourceId,sample.config.serverId);
  for (const map of maps) for (const c of map?.collectors ?? []) {
    if (c.enabled && (c.type==="server" || c.type==="docker")) bind(c.resource_id,c.server_id);
  }
  const resources = new Map<string,Resource>();
  const links = new Map<string,TopologyConfig["links"][number]>();
  const groups = rows.map(({project,resources:items},i)=>{
    const list=items ?? [];
    for (const r of list) {
      const ids=bindings.get(r.id);
      const prev=resources.get(r.id);
      const projectIds=[...new Set([...(prev?.projectIds ?? []),project.id])];
      const serverId=r.serverId || prev?.serverId || (ids?.size===1 ? [...ids][0] : undefined);
      resources.set(r.id,{...r,projectIds,serverId});
    }
    for (const e of maps[i]?.topology?.links ?? []) {
      if (e.from!==e.to && list.some(r=>r.id===e.from) && list.some(r=>r.id===e.to))
        links.set(JSON.stringify([e.from,e.to]),e);
    }
    return {name:project.name,resource_ids:list.map(r=>r.id)};
  });
  const outgoing=new Set([...links.values()].map(e=>e.from));
  function connect(from:string,to:string) {
    if (from===to || outgoing.has(from) || !resources.has(to) || links.has(JSON.stringify([to,from]))) return;
    links.set(JSON.stringify([from,to]),{from,to});
    outgoing.add(from);
  }
  for (const r of resources.values()) if (r.upstream) connect(r.id,r.upstream);
  for (const r of resources.values()) {
    if (!["domain","cdn","origin"].includes(r.kind) || outgoing.has(r.id)) continue;
    const candidates=new Set<string>();
    for (const {resources:list,project} of rows) {
      if (!list?.some(item=>item.id===r.id)) continue;
      const target=storageTarget(r,list,project.name);
      if (target) candidates.add(target.id);
    }
    if (candidates.size===1) connect(r.id,[...candidates][0]);
  }

  // A direct host edge (or a self-hosted API backed by a container) can
  // supply a missing binding. Never infer deployment just from membership.
  for (const {from,to} of links.values()) {
    const child=resources.get(from), parent=resources.get(to);
    if (!child || !parent?.serverId || child.serverId) continue;
    if (parent.kind==="server" || (child.kind==="backend" && child.provider==="self" && (parent.container || parent.kind==="container")))
      bind(from,parent.serverId);
  }
  for (const [id,ids] of bindings) {
    const r=resources.get(id);
    if (r && !r.serverId && ids.size===1) resources.set(id,{...r,serverId:[...ids][0]});
  }
  const origins=new Set(groups.flatMap((g,i)=>maps[i]?.topology?.show_origins ? g.resource_ids : []));
  const config:TopologyConfig={groups,links:[...links.values()].map(e=>
    origins.has(e.from) && resources.get(e.to)?.kind!=="storage" ? {...e,showOrigin:true} : e)};
  const readings=new Map<string,Collector>();
  for (const sample of samples) {
    const r=resources.get(sample.resourceId || "");
    if (!r || !sample.enabled || sample.type!=="docker" || sample.config.serverId!==r.serverId) continue;
    const current=readings.get(r.id);
    if (!current || (sample.lastRun||"")>(current.lastRun||"")) readings.set(r.id,sample);
  }
  return {resources:[...resources.values()],config,readings};
}

type TrafficSource = {project:string;metric:string;factor:number;daily:boolean;points?:Point[]};
const asMB:Record<string,number> = {B:1e-6,KB:.001,MB:1,GB:1000,TB:1e6,KiB:.001024,MiB:1.048576,GiB:1073.741824};

// A collector may publish the same counter in several units. Keep the
// dashboard's scaled series when the topology refers to its MB equivalent.
function trafficKey(project:string,metric:string) {
  return JSON.stringify([project,metric.replace(/_(?:[kmgt]i?b|bytes)$/i,"_bytes")]);
}

// Use the same recorded increments as the homepage, never request counts,
// database sizes, or a second copy of the same project's traffic metric.
export function trafficSources(board:Widget[], rows:OverviewRow[], maps:(ProjectMap|undefined)[]) {
  const result=new Map<string,TrafficSource>();
  for (const widget of board) {
    const bars:Breakdown|undefined=widget.data?.breakdown;
    const factor=asMB[widget.config?.unit];
    if (!bars?.sources || bars.step!==3600 || !Number.isFinite(factor)) continue;
    const from=bars.from-bars.from%3600;
    for (const {project,metric,values} of bars.sources) {
      const key=trafficKey(project,metric);
      if (result.has(key)) continue;
      const points=values.flatMap((v,i)=>v===null?[]:[{t:from+i*3600,v}]);
      result.set(key,{project,metric,factor,daily:false,points});
    }
  }
  maps.forEach((map,i)=>{
    const config=map?.topology;
    const project=rows[i].project.id;
    const factor=asMB[config?.traffic_unit || "MB"];
    if (!config || !Number.isFinite(factor)) return;
    for (const group of config.groups || []) {
      const metric=group.traffic_metric;
      if (!metric) continue;
      const key=trafficKey(project,metric);
      if (!result.has(key)) result.set(key,{project,metric,factor,daily:!!config.daily_totals});
    }
  });
  return [...result.values()];
}

export function hourlyTraffic(sources:TrafficSource[], to:number) {
  const totals=new Map<number,number>();
  const from=to-86400;
  for (const source of sources) {
    let last:Point|undefined;
    for (const p of source.points ?? []) {
      if (p.t>to || !Number.isFinite(p.v) || p.v<0) continue;
      const t=p.t-p.t%3600;
      let value=p.v;
      if (source.daily) {
        const midnight=Math.floor((p.t+28800)/86400)*86400-28800;
        if (last && last.t>=midnight) {
          if (p.v<last.v) continue;
          value-=last.v;
        } else if (p.t>=midnight+3600 || midnight<from) {
          last=p;
          continue;
        }
        last=p;
      }
      if (t>=from-from%3600) totals.set(t,(totals.get(t) ?? 0)+value*source.factor);
    }
  }
  return Array.from(totals,([t,v])=>({t,v})).sort((a,b)=>a.t-b.t);
}

export function projectTraffic(sources:TrafficSource[],rows:OverviewRow[],to:number) {
  const grouped=new Map<string,TrafficSource[]>();
  for (const source of sources) {
    const list=grouped.get(source.project) ?? [];
    list.push(source);
    grouped.set(source.project,list);
  }
  return rows.flatMap(({project})=>{
    const group=grouped.get(project.id);
    if (!group) return [];
    const points=hourlyTraffic(group,to);
    const total=points.length ? points.reduce((sum,p)=>sum+p.v,0) : null;
    return [{id:project.id,label:project.name,points,total}];
  });
}
