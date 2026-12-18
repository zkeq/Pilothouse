import { RowsSkeleton, WidgetSkeleton } from "../components/Skeletons";
import { useRef, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, BookOpen, Bot, Check, Clock3, Copy, Eye, EyeOff, KeyRound, Plus, SquareTerminal, Trash2 } from "lucide-react";
import { ApiError, del, get, post } from "../lib/api";
import { activeConnection } from "../lib/conn";
import { agentDocs, agentPrompt, externalPath, keysPath, type Credential, type ExternalAccess, type ExternalKey } from "../lib/externalAgent";
import { relTime } from "../lib/format";
import { copyText } from "../components/AgentSteps";
import { Field, Modal, toast } from "../components/ui";
import "../external-agent.css";

const scopes = { panel: "面板编辑", ops: "服务器运维" };
const date = (value: string) => new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function NewKey({ credentials, close, done }: { credentials: Credential[]; close: () => void; done: (id: string) => void }) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ExternalKey["scope"]>("panel");
  const [grants, setGrants] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function create() {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const key = await post<ExternalKey>(keysPath, { name: name.trim(), scope, credentials: grants });
      done(key.id);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <Modal title="新建外置 Agent 密钥" onClose={close} footer={<>
    <button className="btn ghost" onClick={close}>取消</button>
    <button className="btn primary" disabled={busy || !name.trim()} onClick={create}>生成密钥</button>
  </>}>
    <div className="ext-form">
      <Field label="Agent 名称" hint="有效期 30 天，期间可随时查看和撤销。">
        <input autoFocus className="input" maxLength={60} placeholder="例如 Codex · 日常运维" value={name} onChange={e => setName(e.target.value)} />
      </Field>
      <div role="group" aria-label="访问范围">
        {(["panel", "ops"] as const).map(s => <button key={s} className="ext-option" aria-pressed={scope===s} onClick={() => setScope(s)}>
          <span><strong>{scopes[s]}</strong><small>{s==="panel" ? "读取项目指标，编辑架构图、组件源码、尺寸和布局，预览数据。" : "包含面板编辑，还能配置采集器、告警和动作、删除项目，在本机和已连接服务器执行命令。"}</small></span>
          {scope===s && <Check size={17}/>}
        </button>)}
      </div>
      {scope==="ops" && <div className="notice">仅交给可信 Agent。命令可直接执行并访问主机文件，权限与服务进程或对应 SSH 账号相同。</div>}
      {!!credentials.length && <details className="ext-grants">
        <summary>授权读取已保存的密钥 · 已选 {grants.length}</summary>
        <p className="muted">勾选后对方可按项读取明文。密钥换新后需重新授权。运维操作可直接复用 SSH 连接。</p>
        <div>{credentials.map(c => <label key={c.id}>
          <input type="checkbox" checked={grants.includes(c.id)} onChange={e=>setGrants(e.target.checked ? [...grants,c.id] : grants.filter(id=>id!==c.id))}/>
          {c.name}
        </label>)}</div>
      </details>}
      {error && <div className="notice error">{error}</div>}
    </div>
  </Modal>;
}

function KeyList({ items, selected, select, create, disabled }: {
  items: ExternalKey[]; selected?: string; select: (id: string) => void; create: () => void; disabled: boolean;
}) {
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = active.current;
    const list = button?.parentElement;
    if (!button || !list) return;
    if (list.scrollWidth > list.clientWidth) list.scrollLeft = button.offsetLeft - 4;
    if (list.scrollHeight > list.clientHeight) list.scrollTop = button.offsetTop - 4;
  }, [selected]);
  return <aside className="ext-rail" aria-label="Agent 密钥">
    <div className="ext-line">
      <strong>密钥列表 <span>{items.length}</span></strong>
      <button className="btn sm" disabled={disabled} onClick={create}><Plus size={15}/>新建密钥</button>
    </div>
    {items.length > 0 ? <div className="ext-keys">
      {items.map(k => <button key={k.id} ref={selected===k.id ? active : null} aria-current={selected===k.id}
        title={k.name} onClick={()=>select(k.id)} disabled={disabled}>
        <span className="ext-symbol"><Bot size={18}/></span>
        <span><strong>{k.name}</strong><small>{scopes[k.scope]} · {Math.max(1,Math.ceil((Date.parse(k.expiresAt)-Date.now())/86400000))} 天后到期</small></span>
      </button>)}
    </div> : <p className="ext-empty">为每个 Agent 单独创建一把密钥，即可在这里切换和管理。</p>}
  </aside>;
}

function PromptPreview({ text }: { text: string }) {
  return <pre role="region" tabIndex={0} className="ext-preview" aria-label="Agent 提示词">
    {text.split(/(### [^\n]+|^ph_[a-z_]+(?= \{)|^\{[^\n]+|^.{2,8}：)/gm).map((part,i) =>
      i%2 ? <span key={i} className={part.startsWith("###") ? "ext-section" : part.endsWith("：") ? "ext-label" : "ext-sample"}>{part}</span> : part)}
  </pre>;
}

function AgentDocs({base,scope,close}:{base:string;scope?:ExternalKey["scope"];close:()=>void}) {
  const docs=agentDocs(base,scope);
  const demo=activeConnection()?.kind==="demo";
  const [view,setView]=useState(false);
  const {data,error}=useQuery({queryKey:["agent-schema",base,scope],enabled:view && !demo,
    queryFn:()=>get("/api/external-agent/schema?scope="+(scope||"ops")),retry:false});
  return <Modal title="外置 Agent 接入文档" wide onClose={close}>
    <div className="ext-docs">
      <p>前 3 份文档可直接阅读。调用接口规范时请携带 Agent SK，地址里不含密钥。</p>
      {docs.map((d,i)=><div className="ext-doc" key={d.label}>
        <div>
          {i===3 ? <button className="ext-link" disabled={demo} onClick={()=>setView(!view)}>{d.label} · {view?"收起":"预览 JSON"}</button>
            : demo ? <strong>{d.label}</strong> : <a href={d.url} target="_blank" rel="noreferrer">{d.label} <ArrowUpRight size={13}/></a>}
          <code>{d.url}</code>
        </div>
        <button className="btn sm" aria-label={"复制"+d.label+"地址"} onClick={()=>copyText(d.url)}><Copy size={14}/>复制地址</button>
      </div>)}
      {view && <pre className="ext-preview">{error?error.message:data?JSON.stringify(data,null,2):"加载中…"}</pre>}
    </div>
  </Modal>;
}

function AgentAccess({ item, credentials, base, refresh, busy, setBusy }: {
  item?: ExternalKey; credentials: Credential[]; base: string;
  refresh: () => void; busy: boolean; setBusy: (value: boolean) => void;
}) {
  const [task, setTask] = useState("");
  const [editTask, setEditTask] = useState(false);
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [docs, setDocs] = useState(false);
  const grants = credentials.filter(c => item?.credentials.includes(c.id));
  const preview = agentPrompt(base,item,secret || (item ? "〈复制提示词时填入当前 Agent SK〉" : "〈生成 Agent SK 后自动填入〉"),task);
  async function run(action: "view" | "copy" | "prompt" | "revoke") {
    if (busy || !item) return;
    if (action==="view" && secret) return setSecret("");
    setBusy(true);
    const path = keysPath + "/" + item.id;
    try {
      if (action==="revoke") {
        await del(path);
        setSecret("");
        setConfirm(false);
        refresh();
        toast("已撤销当前 Agent SK");
        return;
      }
      const { token } = await post<{ token: string }>(path + "/reveal");
      if (!token) throw new Error("未获取到密钥");
      if (action==="view") setSecret(token);
      else await copyText(action==="copy" ? token : agentPrompt(base, item, token, task));
    } catch (e) { toast((e as Error).message, "error"); refresh(); }
    finally { setBusy(false); }
  }
  return <>
    <section className="ext-sk" aria-label="Agent SK">
      {item ? <>
        <div className="ext-line">
          <div className="ext-id"><h2>{item.name}</h2><span className="ext-role">{scopes[item.scope]}</span></div>
          <button className="btn ghost sm" disabled={busy} onClick={()=>setConfirm(true)}><Trash2 size={13}/>撤销</button>
        </div>
        <div className="ext-line">
          <div className="ext-token">
            <KeyRound size={15}/>
            <input aria-label="Agent SK" readOnly spellCheck={false} value={secret || "pha_••••••••••••••••"} onFocus={e=>e.currentTarget.select()}/>
            <button className="btn ghost icon" aria-label={secret ? "隐藏密钥" : "查看密钥"} disabled={busy} onClick={()=>run("view")}>{secret ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
          </div>
          <button className="btn" disabled={busy} onClick={()=>run("copy")}><Copy size={14}/>复制 SK</button>
        </div>
        <div className="ext-info"><Clock3 size={13}/><span>{date(item.expiresAt)} 到期</span><span>{item.lastUsed ? "最近使用 "+relTime(item.lastUsed) : "尚未使用"}</span></div>
        {!!item.credentials.length && <p>已授权读取 · {grants.map(c=>c.name).join("、") || "原凭据已失效"}</p>}
      </> : <div className="ext-intro">
        <span className="ext-symbol"><KeyRound size={21}/></span>
        <div><h2>创建第一把 Agent SK</h2><p>选择面板编辑或服务器运维权限。密钥有效期为 30 天，期间可随时查看、复制或撤销。</p></div>
      </div>}
    </section>
    <section className="ext-prompt">
      <div className="ext-line">
        <div className="ext-id"><SquareTerminal size={17}/><strong>Agent 提示词</strong><button className="ext-link ext-doc-open" onClick={()=>setDocs(true)}><BookOpen size={14}/>接入文档</button></div>
        <div className="ext-actions">
          <button className="ext-link" onClick={()=>setEditTask(!editTask)}>{editTask?"收起任务":task?"修改任务":"添加任务"}</button>
          <button className="btn primary" disabled={!item || busy} onClick={()=>run("prompt")}><Copy size={15}/>复制提示词</button>
        </div>
      </div>
      {editTask && <textarea className="textarea" autoFocus rows={2} aria-label="任务说明" value={task} onChange={e=>setTask(e.target.value)} placeholder="例如，为主容器添加最近 24 小时的内存曲线。"/>}
      <PromptPreview text={preview}/>
      <div className="ext-line ext-caption">
        <span>{item ? "复制时会带上「"+item.name+"」的 SK。" : "新建密钥后即可复制。"}</span>
        <button className="ext-link ext-doc-mobile" onClick={()=>setDocs(true)}><BookOpen size={14}/>接入文档</button>
      </div>
    </section>
    {docs && <AgentDocs base={base} scope={item?.scope} close={()=>setDocs(false)}/>}
    {confirm && item && <Modal title="撤销 Agent SK" onClose={()=>setConfirm(false)} footer={<>
      <button className="btn ghost" onClick={()=>setConfirm(false)}>取消</button>
      <button className="btn danger" disabled={busy} onClick={()=>run("revoke")}>确认撤销</button>
    </>}><div>「{item.name}」的 SK 将立即失效。其他 Agent 的 SK、已创建的图表和采集器会保留。</div></Modal>}
  </>;
}

export default function ExternalAgent() {
  const conn = activeConnection()!;
  const demo = conn.kind==="demo";
  const base = (demo ? "https://demo.invalid" : conn.url.replace(/\/+$/, "")) + externalPath;
  const preference = "ph.external-choice."+conn.id;
  const [selected, setSelected] = useState(()=>localStorage.getItem(preference));
  const select = (id: string) => { setSelected(id); localStorage.setItem(preference,id); };
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey:["external-keys",conn.id], queryFn:async()=>{
      const access = await get<ExternalAccess>(keysPath);
      if (!Array.isArray(access?.keys)) throw new ApiError("服务端尚未支持外置 Agent",404);
      return access;
    },retry:false,refetchInterval:30000,refetchOnMount:"always",
  });
  const keys = [...(data?.keys || [])].reverse();
  const current = keys.find(k=>k.id===selected) || keys[0];
  const credentials = data?.credentials || [];
  const old = error instanceof ApiError && error.status===404;
  return <div className="ext-page">
    <header className="page-head">
      <div><h1>外置 Agent</h1><p>把专属提示词交给 Agent，让它接入项目、维护图表或检查服务状态。</p></div>
    </header>
    {demo && <div className="notice">演示模式下的 SK 仅供预览，无法访问真实服务器。</div>}
    {error && <div className="notice error">{old
      ? <>当前服务端还没有外置 Agent 接口。<Link to="/settings">前往设置更新服务端 <ArrowUpRight size={14}/></Link></>
      : <>{error.message} <button className="btn sm" onClick={()=>refetch()}>重新加载</button></>}</div>}
    {isLoading ? <div className="ext-layout"><div className="panel"><RowsSkeleton/></div><div className="panel sk-inset"><WidgetSkeleton/><RowsSkeleton/></div></div> : <div className="ext-layout">
      <KeyList items={keys} selected={current?.id} select={select} create={()=>setCreating(true)} disabled={!data || busy}/>
      <div className="ext-detail">
        <AgentAccess key={current?.id || "empty"} item={current} credentials={credentials} base={base} refresh={()=>refetch()} busy={busy} setBusy={setBusy}/>
      </div>
    </div>}
    {creating && <NewKey credentials={credentials} close={()=>setCreating(false)} done={id=>{select(id);setCreating(false);refetch();}}/>}
  </div>;
}
