import {test} from "node:test";
import assert from "node:assert/strict";
import {buildGraph,layoutGraph} from "./src/lib/architecture.ts";
import {layoutHealthGraph} from "./src/lib/healthLayout.ts";
import {healthInterval,healthStatus,legacyProjectLinks,projectMembers,projectPath,systemResources,trafficSources,projectTraffic} from "./src/lib/systemHealth.ts";

const resource=(id,kind,props={})=>({id,name:id,kind,endpoint:"",meta:null,provider:"",...props});
const row=(id,...resources)=>({project:{name:id,id},resources});
const topology=(links=[])=>({topology:{groups:[],links}});
const edge=(from,to)=>({from,to});
const graphFor=(rows,maps=[])=>{
  const {resources,config}=systemResources(rows,maps,[]);
  return buildGraph(resources,config);
};

test("a frontend previews its entire project, including the WeChat branch and disconnected resources",()=>{
  const db=resource("shared","database",{serverId:"host"});
  const client=resource("client","container",{serverId:"host",upstream:db.id});
  const publicSite=resource("site","cdn",{upstream:client.id});
  const bot=resource("wechat","container",{serverId:"host",upstream:db.id});
  const isolated=resource("bucket","storage");
  const other=resource("other","container",{serverId:"host",upstream:db.id});
  const graph=graphFor([row("primary",publicSite,client,db,bot,isolated),row("secondary",other,db)]);
  const expected=new Set(["site","client","shared","wechat","bucket"]);
  for (const id of ["site","client","wechat","bucket"]) {
    assert.deepEqual(projectMembers(graph,graph.nodes.get(id).projectIds),expected);
  }
  assert.deepEqual(projectMembers(graph,["secondary"]),new Set(["shared","other"]));
  assert.deepEqual(graph.nodes.get("shared").projectIds,["primary","secondary"]);
  assert.deepEqual(graph.nodes.get("site").projectIds.map(projectPath),["/projects/primary"]);
  assert.deepEqual(graph.nodes.get("shared").projectIds.map(projectPath),["/projects/primary","/projects/secondary"]);
  assert.deepEqual(projectMembers(graph,["removed"]),new Set());
});

test("virtual CDN origins retain ownership when the origin is shared across projects",()=>{
  const api=resource("api","container");
  const make=(id)=>resource(id,"cdn",{meta:{source:"api.example.com"}});
  const map=id=>({topology:{groups:[],links:[edge(id,"api")],show_origins:true}});
  const graph=graphFor([row("a",make("edge1"),api),row("b",make("edge2"),api)],[map("edge1"),map("edge2")]);
  for (const [project,id] of [["a","edge1"],["b","edge2"]]) {
    assert.deepEqual(projectMembers(graph,[project]),new Set([id,"api","origin:api.example.com"]));
  }
});

test("LIVE uses the newest server timestamp and distinguishes cached, delayed and unavailable probes",()=>{
  const now=Date.parse("2026-02-02T13:00:00Z");
  const pulse=(ms,total=1,fresh=total)=>({data:{live:{fresh,total,lastRun:new Date(ms).toISOString()}},dataUpdatedAt:now,isError:false,isPaused:false});
  const good=pulse(now);
  assert.equal(healthInterval,15000);
  assert.deepEqual(healthStatus([pulse(now-1050,2),good,pulse(now,0)],now),{label:"LIVE",latest:now,total:3,fresh:3});
  assert.equal(healthStatus([good,pulse(now,3,1)],now).label,"LIVE");
  assert.equal(healthStatus([pulse(now-15000,3,0)],now).label,"LIVE");
  assert.equal(healthStatus([pulse(now-45000,3,0)],now).label,"等待采样");
  assert.equal(healthStatus([{...good,data:{}}],now).label,"定时采集");
  assert.equal(healthStatus([{...good,isError:true},good],now).label,"部分中断");
  assert.equal(healthStatus([good],now+31000).label,"连接中断");
  assert.equal(healthStatus([pulse(now,0)],now).label,"无主动采集");
});

test("missing storage edge uses exact origin or a unique domain project, respecting configured links",()=>{
  const store=resource("bucket","storage",{endpoint:"files.cos.region.example.com"});
  const other=resource("other","storage",{endpoint:"other.example.com"});
  const cdn=resource("public","cdn",{endpoint:"https://cdn.example.com",meta:{source:"HTTPS://FILES.COS.REGION.EXAMPLE.COM.:443/images"}});
  const rows=[row("app",store,other,cdn),row("second",resource("unrelated","storage",{endpoint:store.endpoint}))];
  assert.deepEqual(graphFor(rows,[topology()]).edges,[edge("public","bucket")]);
  assert.deepEqual(graphFor(rows,[topology([edge("public","other")])]).edges,[edge("public","other")]);
  assert.deepEqual(graphFor([row("app",store,other,{...cdn,meta:null})]).edges,[]);
  assert.deepEqual(graphFor([row("app",store,other,{...cdn,meta:null,upstream:"other"})],[topology()]).edges,[edge("public","other")]);
  assert.deepEqual(graphFor([row("cdn.example.com",store,{...cdn,meta:{source:"origin-alias.example.com"}})]).edges,[edge("public","bucket")]);
  assert.deepEqual(graphFor([row("one",store),row("two",cdn)]).edges,[]);
  assert.equal(store.upstream,undefined);
});

test("legacy project maps place a unique bucket and its CDN side by side without guessing between buckets",()=>{
  const bucket=resource("bucket","storage",{endpoint:"assets.storage.example.com"});
  const cdn=resource("entry","cdn",{endpoint:"https://cdn.example.com"});
  const list=[bucket,cdn];
  const links=legacyProjectLinks(list,"cdn.example.com");
  assert.deepEqual(links,[edge("entry","bucket")]);
  const layout=layoutGraph(buildGraph(list,{groups:[],links}),1600);
  assert.equal(layout.arrows.length,1);
  assert.equal(layout.positions.get("entry").y,layout.positions.get("bucket").y);
  assert.ok(layout.positions.get("entry").x>layout.positions.get("bucket").x);
  const more=[...list,resource("other","storage")];
  assert.deepEqual(legacyProjectLinks(more,"cdn.example.com"),[]);
  assert.deepEqual(legacyProjectLinks([bucket,{...cdn,meta:{source:bucket.endpoint}}],"Assets"),links);
  assert.deepEqual(legacyProjectLinks([{...bucket,upstream:"entry"},cdn],"cdn.example.com"),[edge("bucket","entry")]);
  assert.deepEqual(legacyProjectLinks([{...cdn,upstream:"other"},bucket],"cdn.example.com"),[edge("entry","other")]);
});

test("shared resources render once and use the newest reading for the matching host only",()=>{
  const db=resource("db","database",{serverId:"a"});
  const app=resource("app","container");
  const sample=(resourceId,serverId,t)=>({type:"docker",resourceId,enabled:true,config:{serverId},lastRun:t});
  const samples=[sample("db","a","2026-01-02"),sample("db","b","2026-02-01"),sample("db","a","2026-01-01")];
  const rows=[row("first",db,app),row("second",db),row("empty")];
  const maps=[{collectors:[{type:"docker",enabled:true,resource_id:"app",server_id:"a"}]}];
  const {resources,readings}=systemResources(rows,maps,samples);
  assert.equal(resources.length,2);
  assert.equal(readings.get("db"),samples[0]);
  assert.equal(resources.find(r=>r.id==="app").serverId,"a");
  assert.equal(app.serverId,undefined);
  assert.equal(systemResources(rows,maps,[sample("app","b","2026-01-03")]).resources[1].serverId,undefined);
});

function fixture() {
  const db=(id,serverId)=>resource(id,"database",{serverId});
  const app=(id,serverId,upstream)=>resource(id,"container",{serverId,upstream});
  const cdn=(id,upstream)=>resource(id,"cdn",{upstream,provider:"shared",endpoint:id+".example.com"});
  const page=(id,upstream,provider="pages")=>resource(id,"frontend",{upstream,provider});
  return graphFor([
    row("A",db("db1","s1"),app("service1","s1","db1"),cdn("app-api","service1")),
    row("B",db("db2","s2"),app("service2","s2","db2"),app("worker","s2","db2"),cdn("public","service2")),
    row("C",db("managed1"),page("web1","managed1","cloud")),
    row("D",db("managed2"),page("web2","managed2","cloud")),
    row("E",app("service3","s1"),cdn("link3","service3"),page("web3","link3")),
    row("F",db("db3","s2"),app("service4","s2","db3"),cdn("link4","service4"),page("web4","link4")),
    row("G",app("service5","s2"),cdn("link5","service5"),page("web5","link5")),
    row("H",app("service6","s1"),cdn("link6","service6"),page("web6","link6")),
    row("I",resource("store1","storage"),cdn("img","store1"),page("blog","img","site")),
    row("J",resource("store2","storage"),cdn("static","store2"))
  ]);
}

test("29 resources keep their layer, one frame per host and distinct public / API edges",()=>{
  const graph=fixture();
  for (const width of [2300,1470,960,900,790,708,340]) {
    const layout=layoutHealthGraph(graph,width,2);
    const {positions,arrows,frames,nodeWidth,canvas,headings}=layout;
    assert.equal(positions.size,29);
    assert.equal(arrows.length,graph.edges.length);
    assert.equal(headings.length,4);
    assert.ok(nodeWidth>=150);
    if (width>=708) assert.ok(canvas<=width && width-canvas<4);
    else assert.ok(canvas>=width);
    for (const [column,ids] of [
      ["managed1","managed2","store1","store2","db1","db2","db3"],
      ["service1","service2","worker","service3","service4","service5","service6"],
      ["app-api","link3","link4","link5","link6"],
      ["public","static","img","web1","web2","web3","web4","web5","web6","blog"]
    ].entries()) for (const id of ids) assert.equal(positions.get(id).x,headings[column].x,id);
    const hosts=frames.filter(f=>!f.provider);
    assert.deepEqual(hosts.map(f=>f.serverId),["s1","s2"]);
    for (const p of positions.values()) {
      assert.ok(p.x>=0 && p.x+nodeWidth<=canvas && p.y+p.cardHeight<=layout.height);
      for (const q of positions.values()) if (q!==p && q.x===p.x)
        assert.ok(p.y+p.cardHeight<=q.y || q.y+q.cardHeight<=p.y);
      for (const f of hosts) {
        const inside=p.x>=f.x && p.x+nodeWidth<=f.x+f.width && p.y>=f.y && p.y+p.cardHeight<=f.y+f.height
          && !(f.cut && p.x<f.x+f.cut.x && p.y>=f.y+f.cut.y);
        assert.equal(inside,p.r.serverId===f.serverId,p.r.id);
      }
    }
    assert.ok(arrows.every(e=>e.d.startsWith("M") && !/NaN|Infinity/.test(e.d)));
    assert.ok(arrows.some(e=>e.from==="static" && e.to==="store2"));
  }
});

test("explicit role overrides naming and missing layers do not waste columns",()=>{
  const graph=graphFor([row("one",resource("files-api","cdn",{meta:{role:"public"}}),resource("ui","frontend"))]);
  const layout=layoutHealthGraph(graph,920);
  assert.deepEqual(layout.headings.map(h=>h.name),["用户入口"]);
  assert.equal(layout.positions.size,2);
});

test("traffic belongs to each project, using each source once and retaining missing observations",()=>{
  const rows=[row("a"),row("b"),row("c")];
  const widget={config:{unit:"GB"},data:{breakdown:{step:3600,from:3600,sources:[
    {project:"a",metric:"edge",values:[1,null,0]},
    {project:"b",metric:"edge",values:[null,2,null]},
  ]}}};
  const maps=[{topology:{groups:[{traffic_metric:"edge"},{traffic_metric:"backend"}]}},undefined,
    {topology:{groups:[{traffic_metric:"missing"}]}}];
  const sources=trafficSources([widget,widget,{...widget,config:{unit:"次"}}],rows,maps);
  assert.equal(sources.length,4);
  sources.find(s=>s.metric==="backend").points=[{t:3900,v:26}];
  const result=projectTraffic(sources,rows,86400);
  assert.deepEqual(result.map(p=>[p.label,p.total]),[["a",1026],["b",2000],["c",null]]);
  assert.deepEqual(result[0].points,[{t:3600,v:1026},{t:10800,v:0}]);
});

test("the wall counts frontend and backend once even when topology and home use different units",()=>{
  const rows=[row("a")];
  const widget={config:{unit:"GB"},data:{breakdown:{step:3600,from:3600,sources:[
    {project:"a",metric:"cdn.traffic_gb",values:[0.2]},
    {project:"a",metric:"edge.traffic_mb",values:[0.1]},
  ]}}};
  const maps=[{topology:{traffic_unit:"MB",groups:[{traffic_metric:"cdn.traffic_mb"},{traffic_metric:"edge.traffic_mb"}]}}];
  const sources=trafficSources([widget],rows,maps);
  assert.deepEqual(sources.map(s=>s.metric),["cdn.traffic_gb","edge.traffic_mb"]);
  assert.equal(projectTraffic(sources,rows,86400)[0].total,300);
});

test("daily counters reset at midnight in Beijing and do not inflate the preceding hour",()=>{
  const points=[{t:56000,v:501},{t:56600,v:509},{t:57000,v:490},{t:57610,v:4},{t:58000,v:5}];
  const [p]=projectTraffic([{project:"a",metric:"daily",daily:true,factor:1,points}],[row("a")],60000);
  assert.deepEqual(p.points,[{t:54000,v:8},{t:57600,v:5}]);
});
