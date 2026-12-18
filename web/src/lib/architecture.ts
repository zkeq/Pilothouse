import type { Resource, Widget } from "./types";

interface Group {
  name: string;
  resource_ids: string[];
  entry_label?: string;
  legacy?: boolean;
  traffic_metric?: string;
  requests_metric?: string;
}
type Link = {from: string; to: string; label?: string; showOrigin?:boolean};
export interface TopologyConfig {
  groups: Group[];
  links: Link[];
  daily_totals?: boolean;
  traffic_unit?: string;
  show_origins?: boolean;
}

export function projectGraph(board: Widget[]): TopologyConfig | undefined {
  const config = board.find(w => w.type === "resources" && w.config?.topology)?.config.topology;
  if (!Array.isArray(config?.groups) || !Array.isArray(config?.links)) return;
  if (!config.groups.every((g: Group) => typeof g?.name === "string" && Array.isArray(g?.resource_ids))) return;
  if (!config.links.every((e: Link) => typeof e?.from === "string" && typeof e?.to === "string")) return;
  return config;
}

export function buildGraph(resources: Resource[], config: TopologyConfig) {
  const byId = new Map(resources.map(r => [r.id, r]));
  const nodes = new Map<string, Resource>();
  const edges: Link[] = [];
  const add = (id:string) => { const r = byId.get(id); if (r) nodes.set(r.id,r); };
  for (const g of config.groups) g.resource_ids.forEach(add);
  for (const link of config.links) {
    const r = byId.get(link.from);
    if (!r || !byId.has(link.to)) continue;
    add(link.from);
    add(link.to);
    const source = (config.show_origins || link.showOrigin) && r.kind === "cdn" && r.meta?.source;
    if (!source) {
      edges.push(link);
      continue;
    }
    const id = "origin:" + source;
    const projectIds=[...new Set([...(nodes.get(id)?.projectIds ?? []),...(r.projectIds ?? [])])];
    nodes.set(id, {...r, id, projectIds, name:"回源地址", endpoint:source, provider:"", kind:"origin", meta:null, notes:""});
    for (const e of [{from:r.id, to:id, label:link.label}, {from:id, to:link.to}]) {
      if (!edges.some(x => x.from === e.from && x.to === e.to)) edges.push(e);
    }
  }
  return {nodes,edges,groups:config.groups};
}

export type Graph = ReturnType<typeof buildGraph>;

export function nodeLabel(r: Resource) {
  const endpoint = r.endpoint?.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return (r.kind === "cdn" && endpoint) || r.name || endpoint || "";
}

export type DiagramLayout = {
  canvas:number; height:number; nodeWidth:number; nodeHeight:number;
  naturalWidth?:boolean;
  positions:Map<string,{r:Resource;x:number;y:number;cardHeight?:number}>;
  headings?:{name:string;x:number}[];
  frames:{serverId:string;provider?:string;kind?:string;x:number;y:number;width:number;height:number;cut?:{x:number;y:number}}[];
  arrows:(Link & {d:string})[];
};

// Links are stored caller -> dependency. Lay out dependencies first, then
// fan out to their consumers, keeping each resource in exactly one column.
export function layoutGraph({nodes,edges}: Graph, width: number, diskCount=0, onServer=false) {
  const pending = new Set(nodes.keys());
  const columns: Resource[][] = [];
  while (pending.size) {
    const parents = new Set(edges.filter(e=>pending.has(e.to)).map(e=>e.from));
    const ids = [...pending].filter(id=>!parents.has(id));
    if (!ids.length) ids.push(pending.values().next().value!);
    columns.push(ids.map(id=>nodes.get(id)!));
    ids.forEach(id=>pending.delete(id));
  }
  if(onServer && !edges.length && columns.length) {
    const grid = Math.max(1, Math.min(nodes.size, Math.floor(width/174)));
    const resources = columns.pop()!;
    for (let i=0;i<grid;i++) columns.push(resources.filter((_,j)=>j%grid===i));
  }
  const count = columns.length || 1;
  // Small project maps use a stable reading size, independent of the viewport.
  const naturalWidth = !onServer && count <= 2;
  const rows = Math.max(1,...columns.map(c=>c.length));
  const preferredGap = Math.max(16,Math.min(100,width / count * .21));
  const hostOf = (r:Resource) => onServer || ["cdn","domain","origin"].includes(r.kind) ? undefined : r.serverId;
  const hostIds = [...new Set([...nodes.values()].map(hostOf).filter((id):id is string=>!!id))];
  const gutter=hostIds.length ? width<550 ? 6 : 11 : 1;
  width-=gutter*2;
  // Reserve one line for hostnames. Spend spare wire space before enabling scroll.
  const longestHost = Math.max(0, ...[...nodes.values()].map(r => {
    const label = nodeLabel(r);
    return /^[\w-]+(?:\.[\w-]+)+$/.test(label) ? label.length : 0;
  }));
  const minNodeWidth = Math.max(width < 760 ? 152 : 81, Math.min(208, 28 + Math.ceil(longestHost * 6.4)));
  const gap = naturalWidth ? 44 : Math.max(16, Math.min(preferredGap, (width - count * minNodeWidth) / Math.max(1, count - 1)));
  const nodeWidth = naturalWidth ? Math.max(180,minNodeWidth) : Math.min(230,Math.max(minNodeWidth,(width-(count-1)*gap)/count));
  const small = nodeWidth<140;
  const hasUsage=[...nodes.values()].some(r=>r.container||r.kind==="database");
  const nodeHeight = naturalWidth ? (hasUsage ? 108 : 74) : hasUsage ? small ? 146 : 126 : small ? 100 : 86;
  const header=hostIds.length ? (nodeWidth<200 ? 56 : 45) + Math.max(0,diskCount-2)*6 : 0;
  const pitch = nodeHeight + (hostIds.length>1 ? header+gutter+14 : 16);
  let height = (rows-1)*pitch+nodeHeight+header+gutter;
  const canvas = count*nodeWidth+(count-1)*gap+gutter*2;
  const slots = new Map<string,number>();
  const anchor = columns.findIndex(c=>c.length===rows);
  function place(col:number, adjacent:number) {
    const items = columns[col];
    const targets = items.map((node,i)=>{
      const neighbors = edges.flatMap(e=>e.to===node.id?[e.from]:e.from===node.id?[e.to]:[])
        .filter(id=>columns[adjacent]?.some(n=>n.id===id));
      const local = neighbors.filter(id=>hostOf(node) && hostOf(node)===hostOf(nodes.get(id)!));
      const near = (local.length ? local : neighbors).map(id=>slots.get(id)!);
      const ideal = near.length ? near.reduce((a,b)=>a+b,0)/near.length : i+(rows-items.length)/2;
      return {node,ideal};
    }).sort((a,b)=>a.ideal-b.ideal);
    let prev=-1;
    targets.forEach(({node,ideal},i)=>{
      prev=Math.min(rows-items.length+i, Math.max(prev+1,ideal));
      slots.set(node.id,prev);
    });
  }
  if (anchor>=0) {
    place(anchor,-1);
    for(let i=anchor-1;i>=0;i--) place(i,i+1);
    for(let i=anchor+1;i<columns.length;i++) place(i,i-1);
  }
  const positions = new Map(columns.flatMap((col,i)=>col.map(r=>[r.id,{
    r,x:gutter+i*(nodeWidth+gap),y:header+slots.get(r.id)!*pitch
  }] as const)));
  const all=[...positions.values()];
  const frames=hostIds.flatMap(serverId=>{
    const members=all.filter(p=>hostOf(p.r)===serverId);
    const bounds=(list:typeof all)=>{
      const x=Math.min(...list.map(p=>p.x))-gutter;
      const y=Math.min(...list.map(p=>p.y))-header;
      return {serverId,x,y,width:Math.max(...list.map(p=>p.x))+nodeWidth+gutter-x,height:Math.max(...list.map(p=>p.y))+nodeHeight+gutter-y};
    };
    const box=bounds(members);
    const overlaps=all.some(p=>hostOf(p.r)!==serverId && p.x+nodeWidth>box.x && p.x<box.x+box.width && p.y+nodeHeight>box.y && p.y<box.y+box.height);
    return overlaps ? members.map(p=>bounds([p])) : [box];
  });
  const arrows = edges.map(edge=>{
    const source=positions.get(edge.to)!, target=positions.get(edge.from)!;
    const forward=source.x<target.x;
    const x1=source.x+(forward?nodeWidth:0);
    const x2=target.x+(forward?-1:nodeWidth+1);
    const y1=source.y+nodeHeight/2, y2=target.y+nodeHeight/2;
    const mid=(x1+x2)/2;
    const routed=Math.abs(source.x-target.x)>nodeWidth+gap+1;
    // Leave room for the last row's horizontal wire and its stroke in the SVG.
    if (routed) height=Math.max(height,source.y+nodeHeight+9);
    const d=routed
      ? ["M",x1,y1,"H",x1+(forward?gap/2:-gap/2),"V",source.y+nodeHeight+7,"H",x2+(forward?-gap/2:gap/2),"V",y2,"H",x2]
      : ["M",x1,y1,"C",mid,y1,mid,y2,x2,y2];
    return {...edge,d:d.join(" ")};
  });
  return {canvas,height,nodeWidth,nodeHeight,positions,arrows,frames,naturalWidth};
}

export function trafficPoints(points: {t:number;v:number}[], daily: boolean, now: number) {
  if (!daily) return points;
  const offset = 8 * 3600;
  const midnight = Math.floor((now + offset) / 86400) * 86400 - offset;
  return points.filter(p=>p.t >= midnight && p.t < midnight + 86400);
}

export function mergeProjectGraphs(serverId:string, projects: {name:string; resources:Resource[]; topology?:TopologyConfig|null}[]) {
  const all = new Map<string,Resource>();
  const config:TopologyConfig = {groups:[],links:[]};
  const links = new Set<string>();
  for(const p of projects) {
    const resources = p.resources.filter(r=>r.serverId===serverId && !["cdn","domain","origin","server"].includes(r.kind));
    const fallback = {groups:[{name:p.name,resource_ids:resources.map(r=>r.id)}],
      links:resources.flatMap(r=>r.upstream?[{from:r.id,to:r.upstream}]:[])};
    const graph = buildGraph(resources,{...fallback, links:p.topology?.links ?? fallback.links});
    for(const [id,r] of graph.nodes) all.set(id,r);
    config.groups.push({name:p.name,resource_ids:[...graph.nodes.keys()]});
    for(const edge of graph.edges) {
      const id=JSON.stringify([edge.from,edge.to]);
      if(!links.has(id)) config.links.push(edge);
      links.add(id);
    }
  }
  return {resources:[...all.values()],config};
}
