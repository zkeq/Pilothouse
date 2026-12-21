import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Link2, ExternalLink, Pencil, Trash2, Code2, RefreshCw, Power } from "lucide-react";
import { get,post } from "../lib/api";
import { activeConnection } from "../lib/conn";
import { useOverview,useProject } from "../lib/queries";
import { copyText } from "../components/AgentSteps";
import { toast } from "../components/ui";
import { FieldsSkeleton } from "../components/Skeletons";
import { BoardListSkeleton } from "../components/BoardSkeletons";
import "./boards.css";

type Tile={projectId?:string;title:string;type:string;unit:string;metric:string};
export const sections=["metrics","tasks","services","servers","architecture","charts"] as const;
export type Section=typeof sections[number];
export type CardStyle={title?:string;span?:number;height?:number;color?:string;kind?:"area"|"line"|"bar";code?:string};
export type BoardDesign={
  code?:string;
  order?:Section[];width?:number;gap?:number;radius?:number;accent?:string;background?:string;darkBackground?:string;
  sections?:Partial<Record<Section,{title?:string;columns?:number;color?:string}>>;
  cards?:Record<string,CardStyle>;
};
export type Board={design?:BoardDesign;id:string;title:string;projectId:string;origin:string;path:string;enabled:boolean;tasks:boolean;architecture:boolean;widgetIds:string[];serverIds:string[];collectorIds:string[];tiles:Tile[]};
const empty:Board={id:"",title:"",projectId:"",origin:"",path:"",enabled:false,architecture:false,tasks:false,widgetIds:[],serverIds:[],collectorIds:[],tiles:[]};
const api="/api/shared-boards";
export const tileKey=(t:Tile)=>"tile:"+(t.projectId?t.projectId+":":"")+t.metric;
const sampleCode=`function Widget({ctx}) {
  const {cards, services, logs} = ctx.widget;
  const {TimeChart, theme} = ctx;
  return <div style={{display:"grid",gap:16}}>
    <div>{services.length} 项服务 · {logs.length} 条任务</div>
    {cards.map(c => <section key={c.id} style={{background:theme.panel,borderRadius:12,padding:18}}>
      <h3>{c.title}</h3>
      {c.series ? <TimeChart series={c.series} unit={c.unit}/> : <strong>{c.value} {c.unit}</strong>}
    </section>)}
  </div>
}`;

function Options({title,items,value,update}:{title:string;items:{id:string;name:string}[];value:string[];update:(v:string[])=>void}){
  const all=items.every(i=>value.includes(i.id));
  return <section><h3>{title}<button type="button" className="btn sm ghost" onClick={()=>update(all?value.filter(id=>!items.some(i=>i.id===id)):Array.from(new Set([...value,...items.map(i=>i.id)])))}>{all?"清空":"全选"}</button></h3>
    <div className="board-options">{items.map(({id,name})=><label key={id}><input type="checkbox" checked={value.includes(id)} onChange={e=>update(e.target.checked?[...value,id]:value.filter(x=>x!==id))}/>{name}</label>)}
    {!items.length && <small className="muted">暂无可选项</small>}</div>
  </section>
}

export default function Boards(){
  const conn=activeConnection()!;
  const demo=conn.kind==="demo";
  const list=useQuery({queryKey:["shared-boards",conn.id],queryFn:()=>get<Board[]>(api)});
  const overview=useOverview();
  const [edit,setEdit]=useState<Board|null>(null);
  const [saving,setSaving]=useState(false);
  const [source,setSource]=useState("");
  const detail=useProject(edit?(source||edit.projectId):"");
  const d=detail.data;
  const update=(patch:Partial<Board>)=>setEdit(prev=>prev && {...prev,...patch});
  const change=async(op:string,b:Board)=>{
    if(saving)return;
    if(op!=="save" && !confirm((op==="delete"?"删除看板":op==="disable"?"停止分享":"更换链接")+"「"+b.title+"」？原链接将失效。"))return;
    setSaving(true);
    try {
      const visible=new Set([...(b.widgetIds||[]),...(b.tiles||[]).map(tileKey)]);
      const design=b.design && {...b.design,cards:Object.fromEntries(Object.entries(b.design.cards||{}).filter(([id])=>visible.has(id)))};
      await post(api,op==="save"?{op,board:{...b,design}}:{op,id:b.id});
      await list.refetch();
      setEdit(null);
      toast(op==="save"?"已保存看板":"已更新看板");
    }catch(e){toast((e as Error).message,"error")}finally{setSaving(false)}
  };
  const create=()=>{setSource("");setEdit({...empty})};
  const tile=(i:number,patch:Partial<Tile>)=>update({tiles:edit!.tiles.map((t,k)=>i===k?{...t,...patch}:t)});
  return <div className="boards-admin">
    <header className="board-head"><div><h1>{edit?edit.id?"编辑看板":"新建看板":"看板"}</h1>
      <span className="muted">{demo?"演示看板仅在本浏览器内可用":"通过免登录链接查看运行状态，或嵌入管理后台"}</span></div>
      {edit?<button className="btn" onClick={()=>setEdit(null)}>返回列表</button>:<button className="btn primary" onClick={create}><Plus size={16}/>新建看板</button>}
    </header>
    {edit?<form className="panel board-editor" onSubmit={e=>{e.preventDefault();void change("save",edit)}}>
      <section className="board-form"><label>架构和任务来源（可选）<select className="input" value={edit.projectId} onChange={e=>{
        const id=e.target.value;
        const p=overview.data?.projects.find(x=>x.project.id===id);
        setSource(id);
        update({projectId:id,title:edit.title||(p?p.project.name+" · 运行状态":""),architecture:!!id,tasks:false,
          tiles:edit.tiles.map(t=>({...t,projectId:t.projectId||edit.projectId}))});
      }}><option value="">自由组合 · 不绑定项目</option>{overview.data?.projects.map(({project:p})=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>看板名称<input required maxLength={80} className="input" value={edit.title} onChange={e=>update({title:e.target.value})}/></label></section>
      <section><h3>选择数据来源<small className="muted">已选 {edit.widgetIds.length+edit.tiles.length} 个组件 · {edit.collectorIds.length} 项服务 · {edit.serverIds.length} 台服务器</small></h3>
        <select className="input" aria-label="选择数据来源" value={source||edit.projectId} onChange={e=>setSource(e.target.value)}>
          <option value="" disabled>选择项目，可依次从多个项目中选取组件</option>
          {overview.data?.projects.map(({project:p})=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select><p className="muted">切换数据来源会保留已选组件。也可以直接让 Agent 从不同项目中组合数据、编写整页代码。</p>
      </section>
      {detail.isError && <p className="notice error">{detail.error.message}</p>}
      {detail.isLoading && edit.projectId && <FieldsSkeleton/>}
      {edit.projectId && <section><h3>展示内容</h3><div className="board-options">
          <label><input type="checkbox" checked={edit.architecture} onChange={()=>update({architecture:!edit.architecture})}/>项目架构图</label>
          <label><input type="checkbox" checked={edit.tasks} onChange={()=>update({tasks:!edit.tasks})}/>业务任务日志</label>
        </div>{edit.tasks && <p className="muted">持有链接的人可以查看最近 50 条任务的名称、编号、进度、消息和错误。开启日志会更换旧链接。</p>}</section>}
      {d && <>
        <Options title="服务可用性 · 近 90 天" items={d.collectors} value={edit.collectorIds} update={collectorIds=>update({collectorIds})}/>
        <Options title="服务器状态 · IP 已打码" items={d.servers} value={edit.serverIds} update={serverIds=>update({serverIds})}/>
        <Options title="项目组件 · 近 24 小时" items={d.board.filter(w=>["chart","stat","gauge"].includes(w.type)&&!w.config?.sources).map(w=>({id:w.id,name:w.title}))} value={edit.widgetIds} update={widgetIds=>update({widgetIds})}/>
        <section><h3>新增指标组件<button type="button" disabled={!d.metrics?.length} className="btn sm" onClick={()=>update({tiles:[...edit.tiles,{projectId:d.summary.project.id===edit.projectId?undefined:d.summary.project.id,title:"",metric:"",unit:"",type:"chart"}]})}><Plus size={14}/>添加组件</button></h3>
        {edit.tiles.map((t,i)=>(t.projectId||edit.projectId)===d.summary.project.id&&<div className="board-tile" key={i}>
          <select required className="input" aria-label="指标" value={t.metric} onChange={e=>tile(i,{metric:e.target.value})}><option value="">选择指标</option>{d.metrics.map(x=><option key={x}>{x}</option>)}</select>
          <input required className="input" placeholder="标题" value={t.title} onChange={e=>tile(i,{title:e.target.value})}/>
          <select className="input" aria-label="展示方式" value={t.type} onChange={e=>tile(i,{type:e.target.value})}><option value="chart">趋势图</option><option value="stat">数值</option></select>
          <input className="input" placeholder="单位" value={t.unit} onChange={e=>tile(i,{unit:e.target.value})}/>
          <button className="btn icon ghost" type="button" aria-label="移除组件" onClick={()=>update({tiles:edit.tiles.filter((_,k)=>k!==i)})}><Trash2 size={15}/></button>
        </div>)}</section>
      </>}
      <section><h3>自定义看板代码<button type="button" className="btn sm" onClick={()=>update({design:{...edit.design,code:edit.design?.code?"":sampleCode}})}>{edit.design?.code?"恢复默认布局":"使用示例代码"}</button></h3>
        <p className="muted">留空使用默认布局。填写 JSX 后，整页内容由代码绘制，保留 Pilothouse 顶栏。代码随看板公开，请勿包含密钥。</p>
        <textarea className="input mono" aria-label="看板 JSX" spellCheck={false} rows={edit.design?.code?14:3} style={{height:"auto",resize:"vertical",fontSize:13}} placeholder="function Widget({ctx}) { return <h2>{ctx.title}</h2> }" value={edit.design?.code||""} onChange={e=>update({design:{...edit.design,code:e.target.value}})}/>
        <small className="muted">ctx.widget 可用字段包括 cards、services、servers、graph 和 logs。支持 React、CSS 和 SVG。</small>
      </section>
      <section><h3>页面外观</h3><div className="board-form">
        <label>任务卡片列数<select className="input" value={edit.design?.sections?.tasks?.columns??0} onChange={e=>update({design:{...edit.design,sections:{...edit.design?.sections,tasks:{...edit.design?.sections?.tasks,columns:Number(e.target.value)}}}})}>
          {[0,1,2,3,4,5].map(n=><option key={n} value={n}>{n?n+" 列":"自动适应"}</option>)}</select></label>
        <label>最大宽度（px）<input className="input" type="number" min={800} max={2400} placeholder="1280" value={edit.design?.width??""} onChange={e=>update({design:{...edit.design,width:Number(e.target.value)||undefined}})}/></label>
      </div><p className="muted">也可以让 Agent 调整区块顺序、配色、组件跨度，或为指标编写独立的展示组件。</p></section>
      <section><label>自定义访问域名（可选）<input className="input" type="url" placeholder="默认使用服务端地址" value={edit.origin} onChange={e=>update({origin:e.target.value})}/></label>
        <p className="muted">更换域名会重置链接。请将 /status、/assets/* 和 POST /api/public/status 代理至服务端，关闭接口缓存。嵌入 HTTPS 后台需使用 HTTPS 地址。</p>
        <label className="row"><input type="checkbox" checked={edit.enabled} onChange={()=>update({enabled:!edit.enabled})}/>启用免登录分享</label>
      </section>
      <footer><button type="button" className="btn ghost" onClick={()=>setEdit(null)}>取消</button><button className="btn primary" disabled={saving}>{edit.enabled?"保存并分享":"保存草稿"}</button></footer>
    </form>:list.isLoading?<BoardListSkeleton/>:list.isError?<p className="notice error">{list.error.message}</p>:<>
    {list.data?.map(b=>{
      const url=(demo?location.origin:(b.origin||conn.url||location.origin).replace(/\/$/,""))+b.path;
      const open=()=>{setSource("");setEdit({...b,tiles:b.tiles||[],widgetIds:b.widgetIds||[],serverIds:b.serverIds||[],collectorIds:b.collectorIds||[]});};
      return <article className="panel board-entry" key={b.id}>
        <div className="board-head"><h2>{b.title}</h2><span className="muted">{b.enabled?"分享中":"未分享"}</span></div>
        <p className="muted">{b.collectorIds?.length||0} 项服务　{b.serverIds?.length||0} 台服务器　{(b.widgetIds?.length||0)+(b.tiles?.length||0)} 个组件 {b.tasks?"　含业务日志":""}</p>
        <footer>{b.enabled && <>
          <a className="btn primary sm" href={url} target="_blank" rel="noreferrer"><ExternalLink size={14}/>查看看板</a>
          <button className="btn sm" onClick={()=>copyText(url)}><Link2 size={14}/>复制链接</button>
          <button className="btn sm" onClick={()=>copyText('<iframe src="'+new URL(url).href.replace(/"/g,"%22")+'" title="项目监控" width="100%" height="960" referrerpolicy="no-referrer" style="border:0"></iframe>')}><Code2 size={14}/>复制嵌入代码</button>
        </>}
        <button className="btn sm" onClick={open}><Pencil size={14}/>编辑</button>
        {b.enabled && <><button className="btn ghost sm" onClick={()=>change("rotate",b)}><RefreshCw size={14}/>更换链接</button><button className="btn ghost sm" onClick={()=>change("disable",b)}><Power size={14}/>停用</button></>}
        <button className="btn ghost sm" onClick={()=>change("delete",b)}><Trash2 size={14}/>删除</button></footer>
      </article>
    })}
    {!list.data?.length && <div className="panel board-entry muted">还没有看板。新建后可以选择项目架构、服务器、可用性历史和业务日志。</div>}</>}
  </div>
}
