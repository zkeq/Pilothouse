import {test} from "node:test";
import assert from "node:assert/strict";
import {initialView,transformView,constrain,maxZoom,scrollAxis,widthView} from "./src/lib/diagramView.ts";

test("project maps shrink only when needed, center at native size and scroll vertically",()=>{
  const sheet={width:960,height:2000};
  for(const width of [336,976,1456,4816]){
    const frame={width,height:420};
    const view=widthView(frame,sheet);
    assert.equal(view.scale,Math.min(1,(width-16)/sheet.width));
    assert.equal(view.x,(width-sheet.width*view.scale)/2);
    assert.equal(view.y,8);
    assert.equal(scrollAxis(view.y,sheet.height*view.scale,frame.height,65),-65);
    const scrolled=transformView(view,{x:0,y:0},{x:0,y:-65},1,.1);
    assert.equal(scrolled.scale,view.scale);
  }
  assert.equal(widthView({width:0,height:0},sheet).scale,1);
  assert.deepEqual(widthView({width:1440,height:350},{width:230,height:200}),{x:605,y:75,scale:1});
});

test("long system diagrams start at the top at full size and only fit on request",()=>{
  const sheet={width:920,height:2450};
  for (const height of [680,1680]) {
    const frame={width:936,height};
    assert.deepEqual(initialView(frame,sheet,false,true),{x:8,y:8,scale:1});
    const fit=initialView(frame,sheet,true);
    assert.ok(sheet.height*fit.scale+fit.y<=height);
  }
});

test("wheel and pinch zoom preserve the diagram point under the moving anchor",()=>{
  const view={x:-72,y:50,scale:1.5};
  const from={x:135,y:194},to={x:195,y:226};
  const next=transformView(view,from,to,1.25,.2);
  for (const key of ["x","y"])
    assert.equal((from[key]-view[key])/view.scale,(to[key]-next[key])/next.scale);
  assert.equal(transformView(view,from,to,100,.2).scale,maxZoom);
  assert.equal(transformView(view,from,to,.001,.2).scale,.2);
});

test("panning works even when the map fits, without losing the whole drawing",()=>{
  const frame={width:860,height:310},sheet={width:700,height:240};
  const moved=transformView(initialView(frame,sheet),{x:0,y:0},{x:38,y:-25},1,.2);
  assert.deepEqual(constrain(moved,frame,sheet),{x:118,y:10,scale:1});
  const far=constrain({x:-9999,y:9999,scale:1},frame,sheet);
  assert.ok(far.x+sheet.width>0 && far.y<frame.height);
});

test("ordinary wheel motion scrolls long drawings and releases the page at either end",()=>{
  assert.equal(scrollAxis(8,820,400,120),-120);
  assert.equal(scrollAxis(-400,820,400,120),-28);
  assert.equal(scrollAxis(-428,820,400,120),0);
  assert.equal(scrollAxis(-428,820,400,-50),50);
  assert.equal(scrollAxis(8,820,400,-60),0);
  assert.equal(scrollAxis(8,384,400,60),0);
});
