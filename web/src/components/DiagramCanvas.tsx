import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Minus, Plus, Scan } from "lucide-react";
import { constrain, initialView, maxZoom, padding, scrollAxis, transformView, widthView, type Size, type View, type XY } from "../lib/diagramView";

type Props = Size & {
  wall: boolean;
  alignWidth: boolean;
  onWidth: (width: number) => void;
  children: ReactNode;
};

function localPoint(el: HTMLElement, p: {clientX:number;clientY:number}): XY {
  const rect=el.getBoundingClientRect();
  // The native client may also zoom the root element.
  return {x:(p.clientX-rect.left)*el.clientWidth/rect.width,y:(p.clientY-rect.top)*el.clientHeight/rect.height};
}

function gesture(points: Map<number,XY>) {
  const [a,b]=points.values();
  if (!b) return {center:a,distance:1};
  return {center:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
}

export function DiagramCanvas({width,height,wall,alignWidth,onWidth,children}: Props) {
  const ref=useRef<HTMLDivElement>(null);
  const pointers=useRef(new Map<number,XY>());
  const moved=useRef(false);
  const [frame,setFrame]=useState<Size>({width:0,height:0});
  const [camera,setCamera]=useState<View | "fit" | null>(null);
  const sheet={width,height};
  const home=alignWidth ? widthView(frame,sheet) : initialView(frame,sheet,false,wall);
  const fit=initialView({...frame,height:Math.min(frame.height,window.innerHeight*.8)},sheet,true,wall);
  const minZoom=Math.min(.2,fit.scale,home.scale);
  const center={x:frame.width/2,y:frame.height/2};
  const resolve=(v:typeof camera)=>v==="fit"?fit:v?constrain(v,frame,sheet):home;
  const view=resolve(camera);
  const move=(from:XY,to:XY,factor=1)=>setCamera(v=>constrain(transformView(resolve(v),from,to,factor,minZoom),frame,sheet));

  useLayoutEffect(()=>{
    const el=ref.current!;
    const measure=()=>{
      const w=el.clientWidth,h=el.clientHeight;
      onWidth(Math.max(0,w-2*padding));
      setFrame(old=>w===old.width && h===old.height?old:{width:w,height:h});
    };
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return ()=>observer.disconnect();
  },[onWidth]);

  useLayoutEffect(()=>{
    const el=ref.current!;
    const wheel=(e:WheelEvent)=>{
      const unit=e.deltaMode===1?16:e.deltaMode===2?frame.height:1;
      const delta=e.deltaY*unit;
      if (!e.ctrlKey && !e.metaKey) {
        // Scroll a clipped diagram first, then let the page continue at its edges.
        const dx=(e.shiftKey ? delta : e.deltaX*unit),dy=e.shiftKey ? 0 : delta;
        const x=scrollAxis(view.x,width*view.scale,frame.width,dx);
        const y=scrollAxis(view.y,height*view.scale,frame.height,dy);
        if (x || y) {
          e.preventDefault();
          move({x:0,y:0},{x,y});
        }
        return;
      }
      if (!delta) return;
      e.preventDefault();
      const point=localPoint(el,e);
      const step=Math.max(-.35,Math.min(.35,-delta*.009));
      move(point,point,Math.exp(step));
    };
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>el.removeEventListener("wheel",wheel);
  },[frame,width,height,wall,alignWidth,camera]);

  function start(e:PointerEvent<HTMLDivElement>) {
    const active=pointers.current;
    if (e.button!==0 || active.size>=2) return;
    moved.current=active.size>0;
    active.set(e.pointerId,localPoint(e.currentTarget,e));
    // Capture on the actual target so a tap still activates its link or dialog.
    (e.target as Element).setPointerCapture(e.pointerId);
  }
  function drag(e:PointerEvent<HTMLDivElement>) {
    const active=pointers.current;
    if (!active.has(e.pointerId)) return;
    const prev=gesture(active),next=localPoint(e.currentTarget,e);
    if (!moved.current && Math.hypot(next.x-prev.center.x,next.y-prev.center.y)<5) return;
    moved.current=true;
    e.currentTarget.dataset.panning="true";
    active.set(e.pointerId,next);
    const curr=gesture(active);
    move(prev.center,curr.center,curr.distance/prev.distance);
  }
  function end(e:PointerEvent<HTMLDivElement>) {
    const active=pointers.current;
    active.delete(e.pointerId);
    if (!active.size) delete e.currentTarget.dataset.panning;
  }
  const reset=()=>setCamera(null);
  const zoom=(factor:number)=>{
    const rect=ref.current!.getBoundingClientRect();
    const point={...center,y:Math.min(center.y,Math.max(0,window.innerHeight-rect.top)*frame.height/rect.height/2)};
    move(point,point,factor);
  };
  const modifier=/Mac/.test(navigator.platform)?"⌘":"Ctrl";
  const hint="拖动平移，"+modifier+" + 滚轮或双指缩放。方向键平移，按 0 复位";
  return <>
    <div className="topo-toolbar">
      <span className="topo-tip">{modifier} + 滚轮缩放</span>
      <span className="topo-tip touch">单指拖动 · 双指缩放</span>
      <div className="topo-tools" role="group" aria-label="架构图缩放">
        <button type="button" title="缩小" aria-label="缩小架构图" disabled={view.scale<=minZoom} onClick={()=>zoom(1/1.2)}><Minus size={15}/></button>
        <button type="button" className="topo-scale" title="恢复默认大小" aria-label="复位架构图" onClick={reset}>{Math.round(view.scale*100)}%</button>
        <button type="button" title="放大" aria-label="放大架构图" disabled={view.scale>=maxZoom} onClick={()=>zoom(1.2)}><Plus size={15}/></button>
        <button type="button" title="查看全图" aria-label="查看全图" onClick={()=>setCamera("fit")}><Scan size={15}/></button>
      </div>
    </div>
    <div ref={ref} className="topo-scroll" tabIndex={0} role="group" aria-label={"架构画布，"+hint} title={hint}
      data-fit={camera==="fit"} data-contained={view.scale*height<=frame.height && view.scale*width<=frame.width}
      style={{"--sheet-height":Math.ceil(height*home.scale)+2*padding+"px"} as CSSProperties}
      onPointerDown={start} onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDragStart={e=>e.preventDefault()}
      onClickCapture={e=>{if(moved.current && e.detail){e.preventDefault();e.stopPropagation();}}}
      onKeyDown={e=>{
        if(e.ctrlKey || e.metaKey || e.altKey) return;
        const steps:Record<string,XY>={ArrowDown:{x:0,y:-48},ArrowUp:{x:0,y:48},ArrowLeft:{x:48,y:0},ArrowRight:{x:-48,y:0}};
        if (steps[e.key]) move({x:0,y:0},steps[e.key]);
        else if (e.key==="+" || e.key==="=") zoom(1.2);
        else if (e.key==="-") zoom(1/1.2);
        else if (e.key==="0") reset();
        else return;
        e.preventDefault();
      }}
      onFocusCapture={e=>{
        if (e.target===e.currentTarget || !e.target.matches(":focus-visible") || pointers.current.size) return;
        const outer=e.currentTarget.getBoundingClientRect(),node=e.target.getBoundingClientRect();
        const dx=Math.max(0,outer.left-node.left+4)-Math.max(0,node.right-outer.right+4);
        const dy=Math.max(0,outer.top-node.top+4)-Math.max(0,node.bottom-outer.bottom+4);
        if (dx||dy) move({x:0,y:0},{x:dx,y:dy});
      }}>
      <div className="topo-graph" style={{width,height,transform:"translate3d("+view.x+"px,"+view.y+"px,0) scale("+view.scale+")"}}>
        {children}
      </div>
    </div>
  </>;
}
