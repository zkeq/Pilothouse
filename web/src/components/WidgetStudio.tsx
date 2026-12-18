import { WidgetSkeleton } from "./Skeletons";
import { useState, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Plus, Play, X, Pencil } from "lucide-react";
import { get, patch, post } from "../lib/api";
import { useInvalidate, useOverview } from "../lib/queries";
import { boardRange } from "../lib/boardRange";
import type { Widget } from "../lib/types";
import { Field, Modal, toast } from "./ui";
import { WidgetBody } from "./Widget";
import "./widget-studio.css";

const CustomWidget = lazy(() => import("./CustomWidget"));
type Input = {project:string; metric:string; label:string};
type View = {columns?:number; mobileColumns?:number; height?:number; code?:string; miniCode?:string; inputs?:Input[]};
type Props = { w?:Widget; projectId:string; close:()=>void };

const chartCode = (kind:string) => `function Widget({ ctx }) {
  const { TimeChart, lines, unit, height } = ctx;
  return <TimeChart series={lines} kind="${kind}"
    unit={unit} height={height || 210} />;
}`;

const samples:Record<string,string> = {
  "折线图":chartCode("line"),"面积图":chartCode("area"),"柱状图":chartCode("bar"),
  "堆叠柱图":`function Widget({ ctx }) {
  const { TimeChart, usage, lines } = ctx;
  const rows = usage.groups.length ? usage.groups : lines;
  const series = rows.map(s => ({ ...s, kind: "bar", stack: "a" }));
  return <TimeChart series={series} unit={ctx.unit} height={ctx.height || 220} />;
}`,
  "柱线组合":`function Widget({ ctx }) {
  const { TimeChart, usage, lines, theme } = ctx;
  const rows = usage.groups.length ? usage.groups : lines;
  const series = rows.map((s, i) => ({
    ...s, kind: !usage.total && i === 1 ? "line" : "bar", stack: "a"
  }));
  if (usage.trend) series.push({ ...usage.trend, kind: "line", color: theme.series[0] });
  return <TimeChart series={series} unit={ctx.unit} height={ctx.height || 230} />;
}`,
  "数字卡片":`function Widget({ ctx }) {
  const { Sparkline, widget, lines } = ctx;
  const points = lines[0]?.points || [];
  const value = points.at(-1)?.v ?? widget.value;
  return <div>
    <strong style={{ fontSize: 32 }}>{ctx.fmt(value)} {ctx.unit}</strong>
    <Sparkline points={points} height={48} />
  </div>;
}`,
  "仪表盘":`function Widget({ ctx }) {
  const { Gauge, lines, widget } = ctx;
  return <Gauge value={lines[0]?.points.at(-1)?.v ?? widget.value}
    unit={ctx.unit} label={ctx.title} max={100} />;
}`,
  "明细列表":`function Widget({ ctx }) {
  const { rows, items, tasks, alerts, resources } = ctx.widget;
  const list = rows || items || tasks || alerts || resources || ctx.lines;
  return <div>{list.map((r, i) =>
    <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: 6 }}>
      <span>{r.label || r.title || r.name || i + 1}</span>
      <b>{r.value ?? r.status ?? r.kind ?? r.points?.at(-1)?.v}</b>
    </div>
  )}</div>;
}`,
};

function SourceRow({input,change,remove}:{input:Input;change:(v:Input)=>void;remove:()=>void}) {
  const {data}=useOverview();
  const metrics=useQuery({queryKey:["metrics",input.project],enabled:!!input.project,queryFn:()=>get<string[]>("/api/metrics?project="+encodeURIComponent(input.project))});
  return <div className="studio-source">
    <select className="select" aria-label="指标所属项目" value={input.project} onChange={e=>change({...input,project:e.target.value,metric:""})}>
      <option value="">选择项目</option>
      {data?.projects.map(({project:p})=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    <select className="select" aria-label="采集指标" value={input.metric} onChange={e=>change({...input,metric:e.target.value})}>
      <option value="">{metrics.isLoading?"读取中…":metrics.isError?"读取失败":"选择采集指标"}</option>
      {Array.from(new Set([input.metric,...(metrics.data??[])])).filter(Boolean).map(m=><option key={m}>{m}</option>)}
    </select>
    <input className="input" aria-label="指标别名" placeholder="别名" value={input.label} onChange={e=>change({...input,label:e.target.value})}/>
    <button className="btn ghost sm icon" aria-label="移除指标" onClick={remove}><X size={14}/></button>
  </div>;
}

export function WidgetStudio({w,projectId,close}:Props) {
  const inv=useInvalidate();
  const original:View=w?.config.view??{};
  const [title,setTitle]=useState(w?.title??"");
  const [unit,setUnit]=useState(w?.config.unit??"");
  const [view,setView]=useState<View>(()=> w?.type==="custom" && !original.code
    ? {...original,code:w.config.code} : original);
  const [inputs,setInputs]=useState<Input[]>(original.inputs??(w?[]:[{project:projectId,metric:"",label:""}]));
  const [preview,setPreview]=useState<{data:Widget["data"];code:string;key:string}|null>(null);
  const [result,setResult]=useState<string|null>(null);
  const [miniResult,setMiniResult]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const code=view.code?.trim() || "";
  const miniCode=view.miniCode?.trim() || "";
  const current={...view,code:code||undefined,miniCode:miniCode||undefined,inputs:w && inputs.length ? inputs:undefined};
  const key=JSON.stringify([current,inputs,unit,title]);
  const ready=preview?.key===key && result==="" && (!miniCode || miniResult==="");
  const invalid=!!(w && inputs.length && !code && !miniCode) || (!w&&!inputs.length)||inputs.some(s=>!s.project||!s.metric)||(!w&&!title.trim());
  const range=boardRange(w?.data.range || w?.config.range);
  async function run(){
    setBusy(true); setError(""); setResult(null); setMiniResult(null); setPreview(null);
    try{
      const data=await post("/api/widgets/preview",{id:w?.id,range,view:{...current,inputs}});
      setPreview({data,code,key});
      if(!code)setResult("");
    } catch(e){setError((e as Error).message)} finally{setBusy(false)}
  }
  async function save(){
    setBusy(true);setError("");
    try{
      if(w) await patch("/api/widgets/"+w.id,{view:current,title:title.trim(),expectedUpdatedAt:w.updatedAt});
      else await post("/api/projects/"+(projectId||"overview")+"/widgets",{type:"chart",title:title.trim(),size:"lg",config:{series:inputs,kind:"line",unit,view:current}});
      inv("project","overview","design-board");
      toast("已保存到服务端看板"); close();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  const dimensions=([["columns","桌面宽度",12],["mobileColumns","手机宽度",2]] as const);
  const previewWidget:Widget={id:w?.id??"preview",type:w?.type??"chart",title,config:{...w?.config,unit,view:current},projectId,data:preview?.data??{},size:"xl",pinned:false,order:0};
  return createPortal(<Modal wide title={w?"自定义组件 · "+w.title:"添加图表组件"} onClose={close} footer={<>
    {w && <button className="btn ghost sm" style={{marginRight:"auto"}} onClick={()=>{setView({});setInputs([]);setPreview(null);setError("");setResult(null)}}>恢复默认</button>}
    <button className="btn" onClick={run} disabled={invalid||busy}><Play size={14}/>预览</button>
    <button className="btn primary" disabled={busy||invalid||!title.trim()||!!(code||miniCode)&&!ready} onClick={save}>保存到看板</button>
  </>}>
    <div className="studio">
      <div className="studio-fields">
        <Field label="组件标题"><input className="input" aria-label="组件标题" value={title} onChange={e=>setTitle(e.target.value)}/></Field>
        {dimensions.map(([name,label,count])=><Field key={name} label={label}>
          <select className="select" aria-label={label} value={view[name]??""} onChange={e=>setView({...view,[name]:Number(e.target.value)||undefined})}>
            <option value="">自适应</option>
            {Array.from({length:count},(_,i)=><option value={i+1} key={i}>{i+1} / {count} 格</option>)}
          </select>
        </Field>)}
        <Field label="内容高度 · px"><input className="input" aria-label="内容高度" type="number" min={80} max={1200} placeholder="自动" value={view.height??""}
          onChange={e=>setView({...view,height:Number(e.target.value)||undefined})}/></Field>
        {!w && <Field label="单位"><input className="input" aria-label="单位" value={unit} onChange={e=>setUnit(e.target.value)}/></Field>}
      </div>
      <div className="studio-heading"><b>{w?"附加指标":"数据源"}</b>
        <button className="btn sm" disabled={inputs.length>=32} onClick={()=>setInputs([...inputs,{project:projectId,metric:"",label:""}])}><Plus size={14}/>添加指标</button>
      </div>
      {inputs.map((s,i)=><SourceRow key={i} input={s} change={v=>setInputs(inputs.map((x,k)=>i===k?v:x))} remove={()=>setInputs(inputs.filter((_,k)=>k!==i))}/>)}
      {w && <small>原组件数据始终保留在 ctx.widget。添加指标后，ctx.lines 优先使用附加指标。{inputs.length>0&&!code?"请选择模板或填写 JSX 来展示附加指标。":""}</small>}
      <div className="studio-heading"><b>展示代码 · React / SVG</b>
        <select className="select" aria-label="载入模板" value="" onChange={e=>{
          const sample=samples[e.target.value];
          if(sample)setView({...view,code:sample});
        }}><option value="">载入模板</option>{Object.keys(samples).map(k=><option key={k}>{k}</option>)}</select>
      </div>
      <textarea className="input mono" aria-label="组件代码" spellCheck={false} value={view.code??""} placeholder="留空沿用原组件。选择模板开始，或直接编写 function Widget({ ctx }) { … }" onChange={e=>setView({...view,code:e.target.value})}/>
      {!!projectId && <details open={!!original.miniCode}>
        <summary>首页置顶卡片 · 独立 JSX</summary>
        <p>组件置顶后生效。使用相同的 ctx 数据，建议高度 72 像素。留空使用默认小卡片。</p>
        <textarea className="input mono" aria-label="首页卡片代码" spellCheck={false} value={view.miniCode??""} placeholder="function Widget({ctx}) { return <strong>{ctx.fmt(ctx.widget.value)}</strong> }" onChange={e=>setView({...view,miniCode:e.target.value})}/>
      </details>}
      <details><summary>可用数据和内置组件</summary>
        <p>ctx.lines 是图表序列，每条包含 label、metric、points，采样点为 {'{ t, v }'}，t 是 Unix 秒。ctx.widget 是原组件渲染数据，ctx.title、ctx.unit、ctx.height、ctx.theme 可用于排版。</p>
        <p>ctx.TimeChart 支持 line、area、bar。每条序列可指定 kind、color，同名 stack 的柱子叠加。首页用量分组和合计可用 ctx.usage.groups、ctx.usage.total，原始趋势合计用 ctx.usage.trend。还可用 ctx.Sparkline、ctx.Gauge、ctx.HourBars、ctx.fmt。</p>
        <p>代码在浏览器隔离环境中运行，请使用采集器提供数据。不要在代码中填写凭证。</p>
        <pre>{JSON.stringify(preview?.data??w?.data??{},(_k,v)=>Array.isArray(v)&&v.length>4?v.slice(0,4):v,2).slice(0,4800)}</pre>
      </details>
      {preview && <section className="studio-preview"><small>{preview.key===key?"数据预览":"已修改，请重新预览"}</small>
        {preview.code ? <Suspense fallback={<WidgetSkeleton height={view.height}/>}><CustomWidget code={preview.code} data={preview.data} title={title} unit={unit} height={view.height} onResult={setResult}/></Suspense> : <WidgetBody w={previewWidget}/>}
        {miniCode && preview.key===key && <><small>首页小卡片</small>
          <Suspense fallback={<WidgetSkeleton height={72}/>}><CustomWidget code={miniCode} data={preview.data} title={title} unit={unit} height={72} onResult={setMiniResult}/></Suspense>
        </>}
      </section>}
      {(error||result||miniResult) && <div className="notice error">{error||result||miniResult}</div>}
      <small>保存后，同一服务端的所有设备共用此配置。自定义代码需要先预览成功。</small>
    </div>
  </Modal>,document.body);
}

export function BoardStudio() {
  const {data}=useOverview();
  const [project,setProject]=useState("");
  const [current,setCurrent]=useState<Widget|"new"|null>(null);
  const query=useQuery({queryKey:["design-board",project],enabled:!!project,queryFn:()=>get<Widget[]>("/api/boards/"+project)});
  const widgets=(project ? query.data : data?.board)??[];
  const [id,setId]=useState("");
  const selected=widgets.find(x=>x.id===id)??widgets[0];
  return <div className="studio-picker">
    <select className="select" aria-label="选择看板" value={project} onChange={e=>{setProject(e.target.value);setId("")}}>
      <option value="">首页总控台</option>
      {data?.projects.map(({project:p})=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    <select className="select" aria-label="选择组件" value={selected?.id??""} onChange={e=>setId(e.target.value)}>
      {!selected&&<option>{query.isLoading?"加载中…":"暂无组件"}</option>}
      {widgets.map(w=><option key={w.id} value={w.id}>{w.title}</option>)}
    </select>
    <button className="btn" disabled={!selected} onClick={()=>setCurrent(selected)}><Pencil size={14}/>自定义组件</button>
    <button className="btn primary" onClick={()=>setCurrent("new")}><Plus size={14}/>添加组件</button>
    {current&&<WidgetStudio projectId={project} w={current==="new"?undefined:current} close={()=>setCurrent(null)}/>}
  </div>;
}
