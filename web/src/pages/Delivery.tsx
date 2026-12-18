import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { repositoryUrl } from "../lib/repository";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Plus, Copy, Pencil, ClipboardList, FileCode2, Loader2 } from "lucide-react";
import { Field, Modal, toast } from "../components/ui";
import { copyText } from "../components/AgentSteps";
import { get, post } from "../lib/api";
import { useServers } from "../lib/queries";
import type { ProjectDetail } from "../lib/types";
import "../delivery.css";

type Repo = {id:string; name:string; resourceId:string; url:string; serverId:string; directory:string; watch:boolean; branch?:string; headBranch?:string; head?:string; checkedAt?:string; error?:string};
type Release = {id:string; repoId:string; name:string; version:string; sha:string; status:"success"|"failed"|"observed"; at:string; note:string; source:string};
type Ticket = {id:string; repoId:string; deploymentId:string; title:string; at:string; alertId:string; severity:string; evidence:string; status:keyof typeof stages; prompt:string; resolution:string};
type Data = {repos:Repo[]; releases:Release[]; tickets:Ticket[]};
type Dialog = {kind:"bind"|"update"|"unbind"; id?:string};

const stages = {open:"待处理",working:"修复中",verifying:"待验证",resolved:"已解决"};
const stamp = (at:string) => new Date(at).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
const version = (x?:Release) => x ? [x.version,x.sha.slice(0,8)].filter(Boolean).join(" · ") : "暂无成功部署";
function CopyPrompt({ticket}:{ticket:Ticket}) {
  return <button type="button" className="btn sm" onClick={()=>copyText(ticket.prompt)}><Copy size={14}/>复制给 Codex</button>;
}

export default function Delivery({d}:{d:ProjectDetail}) {
  const qc = useQueryClient();
  const pid = d.summary.project.id;
  const endpoint = `/api/projects/${pid}/delivery`;
  const [params,setParams] = useSearchParams();
  const [dialog,open] = useState<Dialog|null>(()=>params.get("ticket") ? {kind:"update",id:params.get("ticket")!} : null);
  const [ticketLimit,setTicketLimit] = useState(6);
  const [saving,setSaving] = useState(false);
  const servers = useServers();
  const {data,refetch,error} = useQuery({queryKey:["delivery",pid],queryFn:({signal})=>get<Data>(endpoint,signal),refetchInterval:15000});
  if (!data) return <div className="panel panel-body">{error ? error.message : <Loader2 size={18} className="spin"/>}</div>;
  const {repos,releases,tickets} = data;
  const repo = repos.find(x=>x.id===dialog?.id);
  const ticket = tickets.find(x=>x.id===dialog?.id);
  const alert = d.alerts?.find(a=>a.id===ticket?.alertId);
  const close = () => {
    if (saving) return;
    open(null);
    if (params.has("ticket")) {
      const next=new URLSearchParams(params);
      next.delete("ticket"); setParams(next,{replace:true});
    }
  };
  const submit = async (ev:FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (saving || !dialog) return;
    const f=Object.fromEntries(new FormData(ev.currentTarget)) as Record<string,string>;
    const {kind:op,id}=dialog;
    setSaving(true);
    try {
      await post(endpoint,{
        op,id,
        repo:op==="bind"?{...f,id,watch:!!f.watch}:undefined,
        ticket:op==="update"?f:undefined,
      });
      void qc.invalidateQueries({queryKey:["repository-links"]});
      await refetch();
      close();
      toast("已保存");
    } catch (e) {toast((e as Error).message,"error")}
    finally {setSaving(false)}
  };
  const titles={bind:repo?"编辑仓库关联":"关联 Git 仓库",unbind:"解除仓库关联",update:"工单详情"};
  const actions={bind:"保存关联",unbind:"确认解除",update:"保存进度"};
  const deployment = releases.find(x=>x.id===ticket?.deploymentId);
  const verified = releases.find(x=>x.repoId===ticket?.repoId && x.status==="success" && ticket && Date.parse(x.at)>Date.parse(ticket.at));

  return <div className="delivery">
    <section className="panel">
      <div className="panel-head">
        <div className="panel-title"><GitBranch size={17}/>关联仓库</div>
        <button className="btn sm" onClick={()=>open({kind:"bind"})}><Plus size={14}/>关联仓库</button>
      </div>
      {!repos.length && <p className="del-empty">分别关联前端、后端或其他服务。配置服务器上的 Git 目录后，Agent 可在排障时只读分析提交和源码差异。</p>}
      {repos.map(r=>{
        const current = releases.find(x=>x.repoId===r.id && x.status==="success");
        const resource = d.summary.resources?.find(x=>x.id===r.resourceId);
        return <article className="del-item" key={r.id}>
          <div className="row"><strong>{r.name}</strong>{resource && <small className="muted">{resource.name}</small>}<span className="grow"/>
            <button className="btn ghost sm" aria-label={"编辑 "+r.name} onClick={()=>open({kind:"bind",id:r.id})}><Pencil size={14}/></button>
          </div>
          <div className="muted mono">{r.url || r.directory}</div>
          <div className="row wrap">
            <span className="row mono"><GitBranch size={13}/>{r.headBranch || r.branch || (r.head?"分离 HEAD":"分支待确认")}{r.head && " · "+r.head.slice(0,8)}</span>
            {current && <small title={new Date(current.at).toLocaleString()}>最近确认上线 {version(current)}</small>}
          </div>
          {r.error && <span className="danger">{r.error}</span>}
          <div className="row wrap">
            {repositoryUrl(r.url) && <a className="btn sm" target="_blank" rel="noopener noreferrer" href={repositoryUrl(r.url)}><FileCode2 size={14}/>查看源码 ↗</a>}
          </div>
        </article>;
      })}
    </section>
    <section className="panel">
      <div className="panel-head">
        <div className="panel-title"><ClipboardList size={17}/>故障工单</div>
        <Link className="btn sm" to={`/projects/${pid}/agent`} state={{draft:"请只读排查这个项目最近的异常，核实关联仓库和故障版本，生成一份可交给 Codex 的故障工单。不要改生产环境。"}}>让 Agent 排查</Link>
      </div>
      {!tickets.length && <p className="del-empty">让 Agent 排查异常并生成工单，在这里复制提示词给 Codex。</p>}
      {tickets.slice(0,ticketLimit).map(t=><article className="del-item" key={t.id}>
        <div className="row"><button className="del-link" onClick={()=>open({kind:"update",id:t.id})}>{t.title}</button>
          <span className="grow"/><span className="pill" data-stage={t.status}>{stages[t.status]}</span></div>
        <div className="muted">{stamp(t.at)} · {repos.find(r=>r.id===t.repoId)?.name || "项目工单"} · {t.severity==="critical"?"严重":t.severity==="info"?"提示":"警告"}</div>
        <div className="del-preview">{t.evidence}</div>
        <div className="row wrap"><CopyPrompt ticket={t}/><button className="btn ghost sm" onClick={()=>open({kind:"update",id:t.id})}>查看详情</button></div>
      </article>)}
      {tickets.length>ticketLimit && <button className="btn ghost" onClick={()=>setTicketLimit(ticketLimit+10)}>显示更多工单</button>}
    </section>
    {dialog && <Modal title={titles[dialog.kind]} wide={dialog.kind==="update"} onClose={close}>
      <form key={dialog.kind} className="stack del-form" onSubmit={submit}>
        {dialog.kind==="bind" && <>
          <div className="del-pair">
            <Field label="服务名称"><input name="name" className="input" required placeholder="如 主服务 API" defaultValue={repo?.name}/></Field>
            <Field label="项目资源"><select name="resourceId" className="select" defaultValue={repo?.resourceId}><option value="">暂不关联</option>
              {d.summary.resources?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          </div>
          <Field label="Git 仓库地址" hint="请勿包含凭据。仓库地址与服务器目录至少填一项。"><input name="url" className="input" placeholder="https://git.example.org/team/api.git" defaultValue={repo?.url}/></Field>
          <Field label="关联分支"><input className="input" name="branch" placeholder="可选，如 main" defaultValue={repo?.branch}/></Field>
          <Field label="源码所在服务器"><select className="select" name="serverId" defaultValue={repo?.serverId}><option value="">仅关联远端地址</option>
            {(servers.data || d.servers)?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="已有 Git 仓库根目录" hint="Agent 只读已提交的版本。"><input name="directory" className="input" placeholder="/srv/api" defaultValue={repo?.directory}/></Field>
          <label><input type="checkbox" name="watch" defaultChecked={repo?.watch}/> 每 5 分钟检查目录 HEAD 变化</label>
        </>}
        {dialog.kind==="unbind" && <p>解除「{repo?.name}」的关联并停止检查。保留历史和工单，服务器文件不受影响。</p>}
        {dialog.kind==="update" && (ticket ? <>
          <div className="row wrap"><strong className="grow">{ticket.title}</strong><CopyPrompt ticket={ticket}/></div>
          <small className="muted">{ticket.id} · {stamp(ticket.at)} {deployment && " · "+version(deployment)}</small>
          <pre>{ticket.prompt}</pre>
          {(alert || verified) && <div className="muted">{alert && "关联告警 · "+({resolved:"已恢复",acked:"已确认",firing:"告警中"}[alert.status])} {verified && "故障后发布 · "+version(verified)}</div>}
          <Field label="处理状态"><select name="status" className="select" defaultValue={ticket.status}>{Object.entries(stages).map(([key,v])=><option value={key} key={key}>{v}</option>)}</select></Field>
          <Field label="进度与验证结果"><textarea name="resolution" className="textarea" defaultValue={ticket.resolution} placeholder="修复版本、回归测试和上线验证结果，结单时必填"/></Field>
        </> : <p>未找到这个工单。</p>)}
        <div className="row wrap">
          {dialog.kind==="bind" && repo && <button type="button" className="btn ghost danger" onClick={()=>open({kind:"unbind",id:repo.id})}>解除关联</button>}
          <span className="grow"/><button type="button" className="btn" disabled={saving} onClick={close}>关闭</button>
          <button disabled={saving || (dialog.kind==="update" && !ticket)} className="btn primary">{saving && <Loader2 className="spin" size={14}/>}{actions[dialog.kind]}</button>
        </div>
      </form>
    </Modal>}
  </div>;
}
