import {test} from "node:test";
import assert from "node:assert/strict";
import {buildGraph,layoutGraph,trafficPoints} from "./src/lib/architecture.ts";

const resources=["cdn","api","bot","database"].map(id=>({id,kind:id,serverId:id==="cdn"?undefined:"srv"}));
const groups=[{name:"Web",resource_ids:["cdn","api"]},{name:"Chat",resource_ids:["bot"]}];
const links=[{from:"cdn",to:"api"},{from:"api",to:"database"},{from:"bot",to:"database"}];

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
    assert.ok(canvas<=width+.01);
  }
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
