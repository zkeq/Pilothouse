import type { DiagramLayout, Graph } from "./architecture";
import type { Resource } from "./types";

type Slot = {r:Resource; column:number; y:number; height:number};
type Group = {key:string; provider:string; kind:string; items:Resource[]};
const layers=["数据与存储","后端与容器","后端域名","用户入口"];
const inset=9, gap=10, heading=26;
const cardHeight=(r:Resource)=>r.container || r.kind==="container" || (r.kind==="database" && r.serverId) ? 92 : 66;

// A CDN can front an API, serve the site itself, or deliver static assets.
// Prefer an explicit role. Follow the dependency graph before using DNS labels.
function layer(r:Resource,graph:Graph) {
  if (["database","storage","queue","cache","server"].includes(r.kind)) return 0;
  if (r.kind==="origin") return 2;
  if (r.kind==="domain" || r.kind==="cdn") {
    const role=r.meta?.role?.toLowerCase();
    if (role==="entry" || role==="public" || role==="frontend") return 3;
    if (role==="api" || role==="backend") return 2;
    // A page may embed public files from an image CDN. This does not
    // turn the bucket's delivery domain into a backend API.
    const origins=graph.edges.filter(e=>e.from===r.id).map(e=>graph.nodes.get(e.to)?.kind);
    if (origins.length && origins.every(k=>k==="storage" || k==="frontend")) return 3;
    const callers=graph.edges.filter(e=>e.to===r.id).map(e=>graph.nodes.get(e.from)?.kind);
    if (callers.some(kind=>kind==="frontend" || kind==="domain" || kind==="cdn")) return 2;
    const host=(r.endpoint || r.name || "").replace(/^https?:\/\//i,"").split(/[.:/]/)[0];
    return /(^|[-_])(api|backend)([-_]|$)/i.test(host) ? 2 : 3;
  }
  if (r.kind==="frontend" && !r.container) return 3;
  return 1;
}

function groupBy(items:Resource[], keyOf:(r:Resource)=>string) {
  const groups=new Map<string,Group>();
  for (const r of items) {
    const key=keyOf(r);
    if (!groups.has(key)) groups.set(key,{key,kind:r.kind,provider:r.provider?.trim().toLowerCase() || "",items:[]});
    groups.get(key)!.items.push(r);
  }
  return [...groups.values()];
}

// Adjacent columns keep the original curved arrow. Longer wires run in the
// channels between columns and step through the nearest free row gap.
function wire(a:Slot,b:Slot,tracks:Slot[][],x:(column:number)=>number,width:number,channel:number) {
  const ay=a.y+a.height/2, by=b.y+b.height/2;
  if (a.column===b.column) {
    const side=a.column===tracks.length-1?-1:1;
    const start=x(a.column)+(side>0?width:0);
    const turn=start+side*(tracks.length===1?10:22);
    return `M${start} ${ay} C${turn} ${ay} ${turn} ${by} ${start+side} ${by}`;
  }
  const sign=a.column<b.column?1:-1;
  const ax=x(a.column)+(sign>0?width:0), bx=x(b.column)+(sign>0?-1:width+1);
  const mid=(ax+bx)/2;
  if (Math.abs(a.column-b.column)===1) return `M${ax} ${ay} C${mid} ${ay} ${mid} ${by} ${bx} ${by}`;
  let d=`M${ax} ${ay} H${ax+sign*channel/2}`, y=ay;
  for (let i=a.column+sign;i!==b.column;i+=sign) {
    const hit=tracks[i].find(c=>y>=c.y-3 && y<=c.y+c.height+3);
    if (hit) {
      const above=hit.y-gap/2, below=hit.y+hit.height+gap/2;
      y=Math.abs(below-by)<Math.abs(above-by) ? below : above;
    }
    d+=` V${y} H${x(i)+(sign>0?width:0)+sign*channel/2}`;
  }
  return d+` V${by} H${bx}`;
}

export function layoutHealthGraph(graph:Graph,width:number,disks=0):DiagramLayout {
  const positions:DiagramLayout["positions"]=new Map(), frames:DiagramLayout["frames"]=[];
  const all=[...graph.nodes.values()];
  if (!all.length) return {canvas:0,height:0,nodeWidth:0,nodeHeight:0,arrows:[],frames,positions};
  const roles=new Map(all.map(r=>[r.id,layer(r,graph)]));
  const keys=layers.map((_,i)=>i).filter(i=>all.some(r=>roles.get(r.id)===i));
  const tracks=keys.map(()=>[] as Slot[]);
  const placed=new Map<string,Slot>();
  const links=new Map(all.map(r=>[r.id,[] as string[]]));
  for (const e of graph.edges) {
    links.get(e.from)?.push(e.to);
    links.get(e.to)?.push(e.from);
  }
  const center=(items:Resource[])=>{
    const near=items.flatMap(r=>links.get(r.id)??[]).flatMap(id=>{
      const slot=placed.get(id);
      return slot ? [slot.y+slot.height/2] : [];
    });
    return near.length ? near.reduce((a,b)=>a+b,0)/near.length : Infinity;
  };
  const role=(r:Resource)=>roles.get(r.id)!;
  const column=(r:Resource)=>keys.indexOf(role(r));
  const pending:{key:string;provider:string;kind:string;start:number;end:number;top:number;bottom:number;cut?:number}[]=[];
  function stack(items:Resource[],start:number,spare=0) {
    let y=start;
    for (const r of items) {
      // Use available space to align each domain with its origin, while
      // reserving the minimum height of every remaining card and header.
      if (spare>0) {
        const ideal=center([r])-cardHeight(r)/2;
        const extra=Number.isFinite(ideal) ? Math.min(spare,Math.max(0,ideal-y)) : 0;
        y+=extra;
        spare-=extra;
      }
      const slot={r,column:column(r),y,height:cardHeight(r)};
      tracks[slot.column].push(slot);
      placed.set(r.id,slot);
      y+=slot.height+gap;
    }
    return y-gap;
  }

  // Each server owns one frame spanning its data and compute columns. A
  // managed database can occupy the free space under the last host's DBs
  // without being enclosed by that server's boundary.
  const internal=groupBy(all.filter(r=>role(r)<2),r=>r.serverId || "");
  const servers=internal.filter(s=>s.key);
  const standalone=internal.find(s=>!s.key)?.items ?? [];
  let bottom=heading;
  let dataStart=heading;
  servers.forEach((server,index)=>{
    const storage=server.items.filter(r=>role(r)===0);
    const services=server.items.filter(r=>role(r)===1);
    const start=column(storage[0] ?? services[0]), end=column(services[0] ?? storage[0]);
    const top=bottom;
    const y=top+47+Math.max(0,disks-2)*6;
    const left=stack(storage,y);
    const right=stack(services,y);
    bottom=Math.max(left,right)+inset;
    const cut=index===servers.length-1 && storage.length && right>left+gap && standalone.some(r=>role(r)===0)
      ? left+inset : undefined;
    pending.push({key:server.key,provider:"",kind:"server",start,end,top,bottom,cut});
    if (storage.length) dataStart=(cut ?? bottom)+gap;
    bottom+=gap;
  });
  stack(standalone.filter(r=>role(r)===0),dataStart);
  stack(standalone.filter(r=>role(r)===1),bottom);

  const extent=()=>Math.max(heading,...[...placed.values()].map(p=>p.y+p.height+inset));
  for (const key of [2,3]) {
    const items=all.filter(r=>role(r)===key);
    const groups=groupBy(items,r=>r.provider?.trim() && r.kind!=="origin" ?
      "provider:"+key+":"+r.kind+":"+r.provider.trim().toLowerCase() : "");
    groups.sort((a,b)=>center(a.items)-center(b.items));
    const size=(g:Group)=>(g.key?29:0)+g.items.reduce((n,r)=>n+cardHeight(r)+gap,0)+inset;
    let spare=Math.max(0,extent()-heading+gap-groups.reduce((n,g)=>n+size(g),0));
    let y=heading;
    for (const group of groups) {
      const top=y;
      group.items.sort((a,b)=>center([a])-center([b]));
      const col=column(group.items[0]);
      y=stack(group.items,top+(group.key?29:0),spare)+inset;
      spare-=y+gap-top-size(group);
      if (group.key) pending.push({...group,start:col,end:col,top:placed.get(group.items[0].id)!.y-29,bottom:y});
      y+=gap;
    }
  }

  const height=extent();
  // Keep the columns readable as the inventory grows. Only the camera scales the drawing.
  const count=keys.length;
  const inner=width-2*inset;
  // Narrow the wire lanes before shrinking cards. On ultrawide displays
  // distribute the extra room between the columns, not inside each card.
  const laneFor=(card:number)=>(inner-card*count)/(count-1);
  const channel=count===1 ? 0 : Math.max(30,laneFor(420),Math.min(54,laneFor(186)));
  const gaps=(count-1)*channel+2*inset;
  const nodeWidth=Math.max(150,Math.min(count===1?380:420,Math.floor((width-gaps)/count)));
  const canvas=count*nodeWidth+gaps;
  const x=(i:number)=>inset+i*(nodeWidth+channel);
  for (const f of pending) frames.push({serverId:f.key,provider:f.provider,kind:f.kind,
    x:x(f.start)-inset,y:f.top,width:x(f.end)-x(f.start)+nodeWidth+2*inset,height:f.bottom-f.top,
    cut:f.cut ? {x:x(f.end)-x(f.start),y:f.cut-f.top} : undefined});
  for (const p of placed.values()) positions.set(p.r.id,{r:p.r,x:x(p.column),y:p.y,cardHeight:p.height});
  const arrows=graph.edges.map(e=>({...e,d:wire(placed.get(e.to)!,placed.get(e.from)!,tracks,x,nodeWidth,channel)}));
  const headings=keys.map((key,i)=>({name:layers[key],x:x(i)}));
  return {canvas,height,nodeWidth,nodeHeight:92,positions,frames,arrows,headings};
}
