import {test} from "node:test";
import assert from "node:assert/strict";
import {buildGraph,layoutGraph,nodeLabel,trafficPoints,mergeProjectGraphs} from "./src/lib/architecture.ts";

const resources=["cdn","api","bot","database"].map(id=>({id,kind:id,serverId:id==="cdn"?undefined:"srv"}));
const groups=[{name:"Web",resource_ids:["cdn","api"]},{name:"Chat",resource_ids:["bot"]}];
const links=[{from:"cdn",to:"api"},{from:"api",to:"database"},{from:"bot",to:"database"}];

test("small project diagrams keep natural widths without stretching on desktop",()=>{
  const pair = buildGraph(resources.slice(0,2),{groups:[groups[0]],links:[links[0]]});
  for(const width of [340,810,1600]){
    const layout=layoutGraph(pair,width);
    assert.equal(layout.naturalWidth,true);
    assert.equal(layout.nodeWidth,180);
    assert.equal(layout.positions.get("cdn").x-layout.positions.get("api").x,224);
    assert.equal(layout.arrows.length,1);
    assert.equal(layoutGraph(pair,width,0,true).naturalWidth,false);
  }
  assert.equal(layoutGraph(buildGraph(resources,{groups,links}),1100).naturalWidth,false);
});

test("the last dependency's cross-column wire fits the mobile SVG",()=>{
  const nodes=new Map(["gateway","api","cdn"].map(id=>[id,{id,kind:id}]));
  const edges=[{from:"cdn",to:"api"},{from:"api",to:"gateway"},{from:"cdn",to:"gateway"}];
  const {arrows,height}=layoutGraph({nodes,edges},320);
  const bottom=Number(arrows[2].d.match(/V ([\d.]+)/)[1]);
  assert.ok(bottom+1<=height);
});

test("one shared dependency, two independent services, only one CDN",()=>{
  for(const width of [300,340,624,1050]){
    const {positions,arrows,frames,canvas,nodeWidth}=layoutGraph(buildGraph(resources,{groups,links}),width);
    const db=positions.get("database"),app=positions.get("api"),bot=positions.get("bot"),cdn=positions.get("cdn");
    assert.equal(positions.size,4);
    assert.equal(arrows.length,3);
    assert.equal(frames.length,1);
    assert.equal(app.x,bot.x);
    assert.equal(cdn.y,app.y);
    assert.ok(bot.y>app.y && db.x<app.x && db.y>app.y && db.y<bot.y);
    assert.ok(frames[0].x+frames[0].width<cdn.x);
    assert.ok(frames[0].x+frames[0].width>app.x+nodeWidth);
    if (width < 400) {
      assert.ok(nodeWidth >= 152 && canvas > width);
      assert.ok(cdn.x + nodeWidth <= canvas);
    } else {
      assert.ok(canvas<=width+.01);
    }
  }
});

test("long hostnames get a single-line slot without breaking the graph bounds",()=>{
  const host="example-api.example.com";
  const cdn={...resources[0],name:"API",endpoint:"https://"+host+"/"};
  assert.equal(nodeLabel(cdn),host);
  const graph=buildGraph([cdn,...resources.slice(1)],{groups,links});
  for(const width of [320,390,624,920,1440]){
    const {canvas,nodeWidth,positions}=layoutGraph(graph,width);
    assert.ok(nodeWidth >= 175);
    assert.ok(positions.get("cdn").x+nodeWidth <= canvas);
    if(width>=624) assert.ok(canvas<=width+.01);
  }
  cdn.endpoint="a".repeat(120)+".example.com";
  assert.ok(layoutGraph(graph,390).nodeWidth<=230);
});

test("independent hosts have distinct frames and a cycle does not lose nodes",()=>{
  const separate=resources.map(r=>r.id==="bot"?{...r,serverId:"other"}:r);
  const {frames,positions}=layoutGraph(buildGraph(separate,{groups,links}),1080);
  assert.equal(frames.length,2);
  for (const f of frames) for (const p of positions.values()) {
    assert.equal(p.x>=f.x && p.x<f.x+f.width && p.y>=f.y && p.y<f.y+f.height,f.serverId===p.r.serverId);
  }
  const cyclic=buildGraph(resources,{groups,links:[...links,{from:"database",to:"api"}]});
  assert.equal(layoutGraph(cyclic,780).positions.size,4);
});

test("traffic snapshots reset at UTC+8 midnight without being added",()=>{
  const samples=[{t:57599,v:99},{t:57600,v:3},{t:57701,v:9}];
  assert.deepEqual(trafficPoints(samples,true,58000),samples.slice(1));
  assert.deepEqual(trafficPoints(samples,false,58000),samples);
});

test("server page excludes external services, deduplicates shared resources and never frames itself",()=>{
  const other = [
    {id:"foreign",kind:"container",serverId:"other"},
    {id:"domain",kind:"domain",serverId:"srv"},
    {id:"self",kind:"server",serverId:"srv"},
    {id:"edge",kind:"cdn",serverId:"srv"}
  ];
  const result=mergeProjectGraphs("srv",[
    {name:"API",resources:[...resources,...other],topology:{groups,links:[...links,{from:"foreign",to:"api"}]}},
    {name:"Jobs",resources:[{id:"worker",kind:"container",serverId:"srv",upstream:"database"},resources[3],resources[1]],topology:null},
  ]);
  const graph=buildGraph(result.resources,result.config);
  assert.deepEqual([...graph.nodes.keys()].sort(),["api","bot","database","worker"]);
  assert.equal(graph.edges.length,3);
  for(const width of [294,900]){
    assert.equal(layoutGraph(graph,width,2,true).frames.length,0);
    assert.equal(layoutGraph(graph,width,2).frames.length,1);
  }
});
