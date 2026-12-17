import { useState } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { patch, post } from "../lib/api";
import { fmtNum } from "../lib/format";
import { useInvalidate } from "../lib/queries";
import type { ProjectDetail, Widget } from "../lib/types";
import { Field, Modal, toast } from "./ui";
import "./ranking.css";

type Entry = { label: string; detail?: string; value: number; share: number };
type Source = { metric: string; label?: string; detail?: string; project?: string };
const modes: Record<string, string> = { last: "最新值", sum: "区间求和", increase: "累计增量", avg: "平均值", max: "峰值" };
const ranges: Record<string, string> = { "1h": "1 小时", "6h": "6 小时", "12h": "12 小时", "24h": "24 小时", "7d": "7 天", "30d": "30 天" };

export function Ranking({w,compact}:{w:Widget;compact?:boolean}) {
  const [expanded,setExpanded] = useState(false);
  const c=w.config, d=w.data;
  const list: Entry[]=d.rows ?? [];
  const limit=compact ? 3 : Math.max(1, Number(c.limit) || 8);
  const unit=c.unit || "";
  const format=(n:number)=>fmtNum(n,c.decimals==null?(Number.isInteger(n)?0:2):Math.min(6,Math.max(0,Number(c.decimals)||0)));
  const description=c.collector_id ? "最新采集" : "近 "+(ranges[c.range || "24h"] || c.range)+" · "+modes[c.agg || "last"];
  if (!list.length) return <div className="muted rank-empty">{c.collector_id ? "暂无有效明细，请检查采集器数据和字段名" : "暂无有效数据，请检查指标和采样时间"}</div>;
  return <div className="rank-widget">
    <div className="rank-summary"><span>{description}</span><span>合计 <strong>{format(d.total)}</strong> {unit}</span></div>
    <table aria-label={w.title}>
      <thead><tr><th>{c.labelTitle || "名称"}</th><th>{c.valueTitle || "数值"}</th><th>占比</th></tr></thead>
      <tbody>{list.slice(0,expanded ? list.length : limit).map((row,i)=>
        <tr key={i}>
          <td><div className="rank-item"><span>{i+1}</span><div><strong>{row.label}</strong>{row.detail && <small>{row.detail}</small>}</div></div></td>
          <td>{format(row.value)} <small>{unit}</small></td>
          <td><div className="rank-share"><i aria-hidden><b style={{width:row.share+"%"}} /></i>
            {d.total>0 ? row.share>0 && row.share<0.1 ? "<0.1%" : row.share.toFixed(1)+"%" : "—"}</div></td>
        </tr>
      )}</tbody>
    </table>
    {d.missing>0 && <small className="muted">{d.missing} 项数据不足，未计入合计</small>}
    {d.count>list.length && <small className="muted">仅显示前 {list.length} 项，占比按全部 {d.count} 项计算</small>}
    {list.length>limit && !compact && <button className="btn ghost sm" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded ? <><ChevronUp size={13}/>收起</> : <><ChevronDown size={13}/>查看全部 {list.length} 项</>}
    </button>}
  </div>;
}

export function RankingEditor({d,w,close}:{d:ProjectDetail; w?:Widget; close:()=>void}) {
  const inv=useInvalidate();
  const [busy,setBusy]=useState(false);
  const [title,setTitle]=useState(w?.title || "服务器访问排行");
  const [cfg,setCfg]=useState<Record<string,any>>(w?.config ?? {
    labelTitle:"服务器", valueTitle:"访问次数", unit:"次", range:"24h", agg:"last", limit:8,
  });
  const [rows,setRows]=useState<Source[]>(cfg.series ?? [{metric:""}]);
  const [snapshot,setSnapshot]=useState(!!cfg.collector_id);
  const edit=(i:number,change:Partial<Source>)=>setRows(rows.map((row,j)=>i===j?{...row,...change}:row));
  const change=(k:string,v:string|number)=>setCfg(old=>({...old,[k]:v}));
  const metrics=d.metrics??[];
  const collectors=d.collectors.filter(c=>c.type==="command" || c.type==="ssh_command" || c.id===cfg.collector_id);
  const invalid=!title.trim() || (snapshot ? !cfg.collector_id : !rows.length || rows.some(r=>!r.metric));
  const save=async()=>{
    setBusy(true);
    try {
      const config:Record<string,any>={...cfg,limit:Math.max(1,Math.min(200,Math.trunc(+cfg.limit)||8))};
      if(snapshot) delete config.series;
      else {delete config.collector_id; config.series=rows}
      if(w) await patch("/api/widgets/"+w.id,{title:title.trim(),config});
      else await post("/api/projects/"+d.summary.project.id+"/widgets",{
        title:title.trim(),type:"ranking",size:"lg",order:Math.max(0,...d.board.map(item=>item.order))+1,config,
      });
      inv("project","overview");
      toast(w ? "排行列表已更新" : "已添加排行列表");
      close();
    } catch(e) {toast((e as Error).message,"error")} finally {setBusy(false)}
  };
  const input=(key:string,label:string,placeholder="")=><Field label={label}><input className="input" aria-label={label}
    value={cfg[key]??""} placeholder={placeholder} onChange={e=>change(key,e.target.value)}/></Field>;
  return <Modal title={w?"编辑排行列表":"添加排行列表"} onClose={close} footer={<>
    <button className="btn ghost" onClick={close}>取消</button>
    <button className="btn primary" onClick={save} disabled={busy || invalid}>{w?"保存修改":"添加到面板"}</button>
  </>}>
    <div className="stack rank-editor">
      <Field label="标题"><input className="input" aria-label="标题" value={title} onChange={e=>setTitle(e.target.value)}/></Field>
      <div className="rank-pair">{input("labelTitle","名称列","名称")}{input("valueTitle","数值列","数值")}</div>
      <div className="rank-pair">{input("unit","单位")}<Field label="默认显示条数"><input className="input" type="number" min={1} max={200} aria-label="默认显示条数" value={cfg.limit??8}
        onChange={e=>change("limit",e.target.value)} onBlur={()=>change("limit",Math.max(1,Math.min(200,Math.trunc(+cfg.limit)||8)))}/></Field></div>
      <div className="arch-switch" aria-label="排行来源">
        <button aria-pressed={!snapshot} onClick={()=>setSnapshot(false)}>项目指标</button>
        <button aria-pressed={snapshot} onClick={()=>setSnapshot(true)}>采集器明细</button>
      </div>
      {snapshot ? <>
        <Field label="采集器" hint="读取最新一次采集返回的 data 数组，每条记录对应一行。">
          <select className="select" aria-label="采集器" value={cfg.collector_id??""} onChange={e=>change("collector_id",e.target.value)}>
            <option value="">{collectors.length ? "选择采集器" : "暂无明细采集器"}</option>
            {collectors.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <div className="rank-pair">{input("labelKey","名称字段","label")}{input("valueKey","数值字段","value")}</div>
        {input("detailKey","补充字段（可选）","detail")}
      </> : <>
        <div className="rank-pair">
          <Field label="统计方式"><select className="select" aria-label="统计方式" value={cfg.agg||"last"} onChange={e=>change("agg",e.target.value)}>
            {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select></Field>
          <Field label="时间范围"><select className="select" aria-label="时间范围" value={cfg.range||"24h"} onChange={e=>change("range",e.target.value)}>
            {Object.entries(ranges).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select></Field>
        </div>
        <small className="muted">每行选择同一单位的指标。每日累计快照选最新值，独立分段数据选区间求和，持续增长的计数器选累计增量。</small>
        {rows.map((r,i)=><div className="rank-source" key={i}>
          <input className="input" aria-label={"名称 "+(i+1)} placeholder="名称" value={r.label||""} onChange={e=>edit(i,{label:e.target.value})}/>
          <select className="select" aria-label={"指标 "+(i+1)} value={r.metric} onChange={e=>{
            const metric=e.target.value;
            const col=d.collectors.filter(c=>c.enabled && c.metricPrefix && metric.startsWith(c.metricPrefix)).sort((a,b)=>b.metricPrefix.length-a.metricPrefix.length)[0];
            const server=d.servers?.find(s=>s.id===col?.config?.serverId);
            edit(i,{metric,label:r.label||server?.name||col?.name||""});
          }}>
            <option value="">{metrics.length?"选择指标":"暂无指标"}</option>
            {r.metric && !metrics.includes(r.metric) && <option value={r.metric}>{r.metric}</option>}
            {metrics.map(m=><option value={m} key={m}>{m}</option>)}
          </select>
          <button className="btn ghost icon" aria-label={"删除第 "+(i+1)+" 行"} disabled={rows.length===1} onClick={()=>setRows(rows.filter((_,j)=>j!==i))}><X size={14}/></button>
        </div>)}
        <button className="btn sm" onClick={()=>setRows([...rows,{metric:""}])}><Plus size={14}/>添加一行</button>
      </>}
    </div>
  </Modal>;
}
