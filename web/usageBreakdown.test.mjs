import assert from "node:assert/strict";
import test from "node:test";
import { bucketLabels, groupUsage, sum, totalTrend, usageAmount, usageShare } from "./src/lib/usageBreakdown.ts";

const midnight = Date.parse("2026-12-17T00:00:00+08:00") / 1000;
const data = {from:midnight-3600,to:midnight+3600,step:3600};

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
