import assert from "node:assert/strict";
import test from "node:test";
import { bucketLabels, groupUsage, intervalBars, projectTrends, sum, totalTrend, usageAmount, usageShare } from "./src/lib/usageBreakdown.ts";

const midnight = Date.parse("2026-12-17T00:00:00+08:00") / 1000;
const data = {from:midnight-3600,to:midnight+3600,step:3600};

test("older nodes use traffic increments for the configured interval, including measured zeros", () => {
  const source={project:"a",metric:"traffic",label:"A",values:[22,0,1]};
  const bars={...data,sources:[source]};
  const lines=[{...source,points:[{t:data.from,v:7},{t:midnight,v:0},{t:midnight+1800,v:15}]}];
  const result=intervalBars(bars,lines,data.from+23,data.to,30);
  assert.equal(result.step,1800);
  assert.deepEqual(result.sources[0].values,[7,null,0,15,null]);
  assert.equal(intervalBars(bars,lines,data.from,data.to,60),bars);
  assert.equal(intervalBars(bars,lines,data.from,data.to),bars);
});

test("request overlays keep the traffic legend and never substitute bytes for missing requests", () => {
  const traffic = [
    {project:"a",color:"green",points:[{t:midnight,v:123}]},
    {project:"b",points:[{t:midnight,v:99}]},
  ];
  const requests = [
    {project:"other",points:[{t:midnight,v:15}]},
    {project:"a",counter:"daily",points:[{t:midnight-1,v:100},{t:midnight,v:4}]},
    {project:"a",counter:"daily",points:[{t:midnight+1,v:6}]},
  ];
  const result = projectTrends(traffic,data,undefined,requests);
  assert.deepEqual(result.map(s=>s.project),["a","b"]);
  assert.equal(result[0].color,"green");
  assert.deepEqual(result[0].points.map(p=>p.v),[100,4,10]);
  assert.deepEqual(result[1].points,[]);
  assert.deepEqual(projectTrends(traffic,data,undefined,[]).map(s=>s.points),[[],[]]);
  assert.deepEqual(projectTrends(traffic,data,5,requests)[0].points.map(p=>p.v),[100,10]);
});

test("one trend per project merges only its sources, respects counters and preserves order", () => {
  const lines = [
    {project:"blog", counter:"daily", points:[{t:midnight-120,v:1},{t:midnight+50,v:2}]},
    {project:"docs", counter:"daily", points:[{t:midnight-60,v:99}]},
    {project:"blog", counter:"daily", color:"orange", points:[{t:midnight-60,v:5},{t:midnight+80,v:3}]},
  ];
  const series = projectTrends(lines,data);
  assert.deepEqual(series.map(s=>s.project),["blog","docs"]);
  assert.equal(series[0].color,"orange");
  assert.deepEqual(series[0].points.map(p=>p.v),[1,6,2,5]);
  assert.deepEqual(series[1].points,lines[1].points);
  assert.deepEqual(projectTrends(lines,data,5)[0].points.map(p=>p.v),[6,5]);
});

test("group sources by project id and preserve missing observations", () => {
  const sources = [
    { project:"a", label:"same", values:[0,3,null] },
    { project:"b", label:"same", values:[null,5,0] },
    { project:"a", label:"backend", values:[null,6,null] },
    { project:"c", label:"C", values:[null,null,null] },
    { project:"d", label:"D", values:[1,null,null] },
  ];
  const groups = groupUsage(sources,new Map([["a","project A"]]));
  assert.deepEqual(groups.map(g=>g.name),["project A","same","D","C"]);
  assert.deepEqual(groups[0].values,[0,9,null]);
  assert.equal(groups[3].total,null);
  assert.equal(sum(groups.map(g=>g.total)),15);
  assert.equal(usageShare(9,15),"60.0%");
  assert.equal(usageAmount(.001,"GB"),"1 MB");
  assert.equal(usageAmount(null,"GB"),"—");
});

test("trend retains asynchronous samples within a bar and resets daily counters only", () => {
  const series = [
    {counter:"daily",points:[{t:midnight-250,v:16},{t:midnight-120,v:18},{t:midnight+120,v:2}]},
    {counter:"daily",points:[{t:midnight-200,v:5},{t:midnight-120,v:8},{t:midnight+240,v:9}]},
    {counter:"total",points:[{t:midnight-240,v:20}]},
  ];
  const trend=totalTrend(series,data);
  assert.deepEqual(trend.map(p=>p.v),[16,36,41,46,22,31]);
  assert.equal(trend[3].t,midnight-120);
  assert.equal(bucketLabels(data,1).tick,"00:00");
});

test("interval trends add matching measurements once and never carry older buckets", () => {
  const lines=[
    {points:[{t:midnight-300,v:10},{t:midnight,v:5}]},
    {points:[{t:midnight-300,v:2},{t:midnight+300,v:6}]},
  ];
  assert.deepEqual(totalTrend(lines,data,5).map(p=>p.v),[12,5,6]);
  assert.deepEqual(totalTrend(lines,data,15).map(p=>p.v),[12,11]);
  assert.deepEqual(totalTrend([],data),[]);
});
