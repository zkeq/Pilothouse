import { ChatSkeleton } from "./Skeletons";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Square,
  Plus,
  MessageSquare,
  Search,
  Loader2,
  Check,
  X,
  Terminal,
  KeyRound,
  ExternalLink,
  Copy,
  Info,
  AlertTriangle,
  ArrowDown, RotateCw, CornerUpLeft, MoreHorizontal, Trash2, Pencil,
  Sparkles,
  History,
  Lightbulb, ChevronDown, Maximize, Minimize,
  ServerCog,
} from "lucide-react";
import { get, post, subscribe, patch, del } from "../lib/api";
import { isIOS } from "../lib/native";
import type { ChatItem, SessionBrief } from "../lib/types";
import { cx, relTime } from "../lib/format";
import { Markdown } from "./Markdown";
import { toast } from "./ui";

import { AgentSteps, CopyText, copyText, groupSteps } from "./AgentSteps";
import { useAgentStatus, useSettings } from "../lib/queries";
import { Link } from "react-router-dom";
import { useChatScroll } from "./useChatScroll";
import { applyChatEvents } from "../lib/agentStream";
import type { StreamEvent } from "../lib/api";
import { activeConnection } from "../lib/conn";

function AskCard({ item, sessionId }: { item: ChatItem; sessionId: string }) {
  const a = item.ask!;
  const [sel, setSel] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const answered = a.answered;
  const qs = a.questions ?? [];
  const single = qs.length === 1 && !qs[0].multi;

  const submit = async (override?: Record<string, string[]>) => {
    const answer: Record<string, string[]> = {};
    for (const q of qs) {
      const picked = override?.[q.id] ?? sel[q.id] ?? [];
      const extra = custom[q.id]?.trim();
      answer[q.id] = extra ? [...picked, extra] : picked;
    }
    setSending(true);
    try {
      await post(`/api/agent/sessions/${sessionId}/answer`, { requestId: a.requestId, answer });
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSending(false);
    }
  };

  const answerText = (() => {
    if (!answered) return "";
    const ans = a.answer;
    if (typeof ans === "string") return ans;
    if (ans && typeof ans === "object") return Object.values(ans).flat().join("、");
    return "";
  })();

  return (
    <div className="card-accent">
      <div className="row" style={{ marginBottom: 10, gap: 8 }}>
        <Sparkles size={15} color="var(--accent)" />
        <b style={{ fontWeight: 600 }}>{a.title || "需要你确认"}</b>
      </div>
      {qs.map((q) => {
        const opts = q.options ?? [];
        const chosen = sel[q.id] ?? [];
        return (
          <div key={q.id} className="stack" style={{ gap: 8, marginBottom: 10 }}>
            {q.question && q.question !== a.title && <div className="text2" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{q.question}</div>}
            {!answered &&
              opts.map((o) => {
                const on = chosen.includes(o.label);
                return (
                  <button
                    key={o.label}
                    className={cx("opt", !q.multi && "radio", on && "on")}
                    disabled={sending}
                    onClick={() => {
                      if (single) {
                        setSel({ [q.id]: [o.label] });
                        submit({ [q.id]: [o.label] });
                        return;
                      }
                      setSel((s) => {
                        const cur = s[q.id] ?? [];
                        const next = q.multi ? (on ? cur.filter((x) => x !== o.label) : [...cur, o.label]) : [o.label];
                        return { ...s, [q.id]: next };
                      });
                    }}
                  >
                    <span className="box">{on && <Check size={11} strokeWidth={3} />}</span>
                    <span>
                      <div>{o.label}</div>
                      {o.description && <div className="muted" style={{ fontSize: 12 }}>{o.description}</div>}
                    </span>
                  </button>
                );
              })}
            {!answered && a.kind !== "confirm" && (
              <input
                className="input"
                placeholder={opts.length ? "或者输入其他答案…" : "输入你的回答…"}
                value={custom[q.id] ?? ""}
                onChange={(e) => setCustom((c) => ({ ...c, [q.id]: e.target.value }))}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && submit()}
              />
            )}
          </div>
        );
      })}
      {answered ? (
        <div className="row" style={{ gap: 6, fontSize: 13 }}>
          <Check size={14} color="var(--ok)" />
          <span className="text2">已回答：{answerText || "—"}</span>
        </div>
      ) : (
        !single && (
          <button className="btn primary sm" onClick={() => submit()} disabled={sending}>
            {sending ? <Loader2 size={13} className="spin" /> : <Check size={13} />} 确认
          </button>
        )
      )}
    </div>
  );
}

function LinkCard({ item, sessionId }: { item: ChatItem; sessionId: string }) {
  const l = item.link!;
  const [cb, setCb] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const relay = async () => {
    setBusy(true);
    try {
      const r = await post<{ result: string }>(`/api/agent/sessions/${sessionId}/relay`, { url: cb });
      setResult(r.result);
      toast("回调已在服务器本机转发");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card-accent">
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <KeyRound size={15} color="var(--accent)" />
        <b style={{ fontWeight: 600 }}>{l.title}</b>
      </div>
      {l.instructions && <div className="text2" style={{ fontSize: 13, marginBottom: 10 }}>{l.instructions}</div>}
      {l.userCode && (
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>设备码</span>
          <span className="mono" style={{ fontSize: 20, letterSpacing: "0.12em", color: "var(--accent-2)" }}>
            {l.userCode}
          </span>
          <button className="btn ghost sm icon" onClick={() => copyText(l.userCode!)} aria-label="复制设备码">
            <Copy size={13} />
          </button>
        </div>
      )}
      <div className="row wrap">
        <a className="btn primary" href={l.url} target="_blank" rel="noreferrer">
          <ExternalLink size={14} /> 打开授权页面
        </a>
        <button className="btn sm" onClick={() => copyText(l.url)}>
          <Copy size={13} /> 复制链接
        </button>
      </div>
      {l.relay && (
        <div className="stack" style={{ gap: 6, marginTop: 12 }}>
          <div className="muted" style={{ fontSize: 12 }}>
            授权后浏览器跳到 <span className="mono">localhost</span> 打不开？把地址栏里的完整地址粘贴到这里，由服务器本机代为完成回调：
          </div>
          <div className="row">
            <input className="input mono" style={{ fontSize: 12 }} placeholder="http://localhost:8976/oauth/callback?code=…" value={cb} onChange={(e) => setCb(e.target.value)} />
            <button className="btn" disabled={!cb || busy} onClick={relay}>
              {busy ? <Loader2 size={13} className="spin" /> : "转发"}
            </button>
          </div>
          {result && <div className="muted mono" style={{ fontSize: 11.5 }}>{result}</div>}
        </div>
      )}
    </div>
  );
}

function FormCard({ item, sessionId }: { item: ChatItem; sessionId: string }) {
  const f = item.form!;
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(f.fields.map((x) => [x.name, x.value ?? ""])));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (f.summary) setBusy(false);
  }, [f.summary]);
  const submit = async () => {
    for (const x of f.fields) if (x.required && !vals[x.name]?.trim()) return toast(`请填写${x.label}`, "error");
    if (!vals.password && !vals.privateKey) return toast("请填写密码或私钥", "error");
    setBusy(true);
    try {
      await post(`/api/agent/sessions/${sessionId}/form`, { requestId: f.requestId, values: vals });
    } catch (e) {
      setBusy(false);
      toast((e as Error).message, "error");
    }
  };
  return (
    <div className="card-accent">
      <div className="row" style={{ gap: 8, marginBottom: 6 }}>
        <ServerCog size={15} color="var(--accent)" />
        <b style={{ fontWeight: 600 }}>{f.title}</b>
      </div>
      {f.submitted ? (
        <div className="row" style={{ gap: 6, fontSize: 13 }}>
          <Check size={14} color="var(--ok)" /> <span className="text2">{f.summary}</span>
        </div>
      ) : (
        <>
          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
            凭据直接发送到你的 Pilothouse 服务端保存，不会进入模型上下文。
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {f.fields.map((x) => (
              <div className="field" key={x.name} style={x.type === "textarea" || x.name === "host" ? { gridColumn: "1 / -1" } : undefined}>
                <label>
                  {x.label}
                  {x.required && <span style={{ color: "var(--accent)" }}> *</span>}
                </label>
                {x.type === "textarea" ? (
                  <textarea className="textarea mono" style={{ minHeight: 70, fontSize: 11.5 }} placeholder={x.placeholder} value={vals[x.name]} onChange={(e) => setVals({ ...vals, [x.name]: e.target.value })} />
                ) : (
                  <input
                    className="input"
                    type={x.type === "password" ? "password" : x.type === "number" ? "number" : "text"}
                    autoComplete={x.type === "password" ? "new-password" : "off"}
                    placeholder={x.placeholder}
                    value={vals[x.name]}
                    onChange={(e) => setVals({ ...vals, [x.name]: e.target.value })}
                  />
                )}
              </div>
            ))}
          </div>
          {f.summary && (
            <div className="notice error" style={{ marginTop: 10 }}>
              {f.summary}
            </div>
          )}
          <button className="btn primary" style={{ marginTop: 12 }} disabled={busy} onClick={submit}>
            {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />} 连接并接入
          </button>
        </>
      )}
    </div>
  );
}

// Only animate new chunks. History and completed messages render synchronously.
function StreamBody({text,live}: {text:string;live:boolean}) {
  const [length,setLength]=useState(live?0:text.length);
  const shown=useRef(length);
  useEffect(()=>{
    let timer=0;
    function next(){
      const rest=text.length-shown.current;
      if(rest<=0)return;
      shown.current+=Math.min(rest,Math.max(2,Math.ceil(rest/6)));
      setLength(shown.current);
      if(shown.current<text.length)timer=requestAnimationFrame(next);
    }
    if(live && !matchMedia("(prefers-reduced-motion: reduce)").matches)timer=requestAnimationFrame(next);
    else setLength(shown.current=text.length);
    return ()=>cancelAnimationFrame(timer);
  },[text,live]);
  return <Markdown text={live?text.slice(0,length):text}/>;
}

function Thinking({ text, live }: { text: string; live:boolean }) {
  const [manual,setOpen]=useState<boolean|null>(null);
  const open=manual ?? live;
  return <div className="trace-thought">
    <button className="trace-trigger" aria-expanded={open} onClick={() => setOpen(!open)}>
      <i className="trace-icon"><Lightbulb size={12}/></i><b className={live?"trace-live":""}>{live?"正在思考":"思考"}</b>
      {!open && <span>{text.slice(0,80)}</span>}<ChevronDown size={13}/>
    </button>
    <div className="trace-fold" data-open={open}><div aria-hidden={!open}>
      <div className={cx("trace-text","msg-assistant",live && "streaming")}><StreamBody text={text} live={live && open}/></div>
    </div></div>
  </div>;
}

const Item = memo(function Item({ item, sessionId, reuse, busy }: { item: ChatItem; sessionId: string; reuse: (msg:string)=>void; busy: boolean }) {
  switch (item.role) {
    case "user":
      return <div className="user-turn"><div className="msg-user">{item.text}</div><div className="turn-actions"><button className="mini-action" aria-label="重新编辑" title="重新编辑" onClick={()=>reuse(item.text || "")}><CornerUpLeft size={14}/></button></div></div>;
    case "assistant":
      return (
        <div className={cx("msg-assistant",item.streaming && busy && "streaming")}>
          <StreamBody text={item.text ?? ""} live={!!item.streaming && busy} />
          {item.text && !item.streaming && <div className="turn-actions"><CopyText value={item.text} label="复制回复"/><time>{new Date(item.at).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})}</time></div>}
        </div>
      );
    case "thinking":
      return item.text ? <Thinking text={item.text} live={busy} /> : null;
    case "tool": return null;
    case "ask":
      return item.ask && !busy && !item.ask.answered ? <small className="muted">确认请求已过期，未执行</small> : item.ask ? <AskCard item={item} sessionId={sessionId} /> : null;
    case "link":
      return item.link ? <LinkCard item={item} sessionId={sessionId} /> : null;
    case "form":
      return item.form && !busy && !item.form.submitted ? <small className="muted">表单已过期</small> : item.form ? <FormCard item={item} sessionId={sessionId} /> : null;
    case "notice":
      return (
        <div className={cx("notice", item.level)}>
          {item.level === "error" || item.level === "warning" ? <AlertTriangle size={14} style={{ flex: "none", marginTop: 2 }} /> : <Info size={14} style={{ flex: "none", marginTop: 2 }} />}
          <span>{item.text}</span>
        </div>
      );
  }
  return null;
});

function SessionEditor({session, anchor, close, saved}: {session:SessionBrief; anchor:HTMLButtonElement; close:()=>void; saved:(title?:string)=>void}) {
  const [name,setName]=useState(session.title);
  const [mode,setMode]=useState<"menu"|"rename"|"delete">("menu");
  const removing=mode==="delete";
  const popup=useRef<HTMLDivElement>(null);
  const [saving,setSaving]=useState(false);
  useLayoutEffect(()=>{
    const node=popup.current!;
    const place=()=>{
      const rect=anchor.getBoundingClientRect();
      const box=node.getBoundingClientRect();
      const scale=box.width/node.offsetWidth||1;
      const top=rect.bottom+box.height+12>innerHeight?rect.top-box.height-5:rect.bottom+5;
      node.style.left=Math.max(8,Math.min(rect.right-box.width,innerWidth-box.width-8))/scale+"px";
      node.style.top=Math.max(8,top)/scale+"px";
    };
    place();
    node.querySelector<HTMLElement>("input,button")?.focus({preventScroll:true});
    window.addEventListener("resize",place);
    return ()=>window.removeEventListener("resize",place);
  },[anchor,mode]);
  useEffect(()=>{
    const dismiss=(e:Event)=>{
      if(!saving && e.target instanceof Node && !popup.current?.contains(e.target) && !anchor.contains(e.target))close();
    };
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();if(!saving){close();anchor.focus({preventScroll:true})}}
    };
    document.addEventListener("pointerdown",dismiss,true);
    document.addEventListener("focusin",dismiss,true);
    document.addEventListener("scroll",dismiss,true);
    document.addEventListener("keydown",escape,true);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss,true);
      document.removeEventListener("focusin",dismiss,true);
      document.removeEventListener("scroll",dismiss,true);
      document.removeEventListener("keydown",escape,true);
    };
  },[anchor,close,saving]);
  const save=async()=>{
    if(saving || (!removing&&!name.trim()))return;
    setSaving(true);
    const url="/api/agent/sessions/"+session.id;
    try {
      if(removing) await del(url);
      else await patch(url,{title:name.trim()});
      saved(removing?undefined:name.trim());
      toast(removing?"已删除会话":"已修改会话标题");
    }catch(e){toast((e as Error).message,"error");setSaving(false)}
  };
  return createPortal(<div ref={popup} role="dialog" aria-label="管理会话" className="session-pop" data-mode={mode}>
    {mode==="menu"?<>
      <button className="btn ghost sm" onClick={()=>setMode("rename")}><Pencil size={14}/>重命名</button>
      <button className="btn ghost sm danger" onClick={()=>setMode("delete")}><Trash2 size={14}/>删除对话</button>
    </>:<>
      {removing?<div><strong>删除这段对话？</strong><p className="muted">会停止当前任务，记录无法恢复。</p></div>:
        <input aria-label="会话标题" className="input" maxLength={100} value={name} placeholder="输入新标题"
          onFocus={e=>e.currentTarget.select()} onChange={e=>setName(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&name.trim()!==session.title)void save()}}/>}
      <div className="row">
        <button className="btn sm ghost" onClick={close} disabled={saving}>取消</button>
        <button className={removing?"btn sm danger":"btn sm primary"} disabled={saving||(!removing&&(!name.trim()||name.trim()===session.title))} onClick={save}>{removing?"确认删除":"保存"}</button>
      </div>
    </>}
  </div>,document.body);
}

type ChatPage = {session:{items?: ChatItem[]}; busy:boolean; hasMore?:boolean};
const SESSION_PAGE_SIZE = 12;
const TURNS_PER_PAGE = 6;
const GLOBAL_SUGGEST = ["扫描本机 Docker", "哪些项目有异常？", "查看服务器负载"];
const PROJECT_SUGGEST = ["查看当前项目的健康状况", "分析近 24 小时流量", "检查最近失败的任务"];

export function AgentChat({ projectId = "", projectName, onClose, compactHead, initialDraft }: { initialDraft?:string; projectId?: string; projectName?: string; onClose?: () => void; compactHead?: boolean }) {
  const qc = useQueryClient();
  const { data: settings } = useSettings();
  const { data: status } = useAgentStatus();
  const [posting,setPosting]=useState(false);
  const [offline,setOffline]=useState(false);
  const [failure,setFailure]=useState("");
  const [reload,setReload]=useState(0);
  const scope="ph.chat."+activeConnection()?.id+"."+projectId;
  const drafts=useRef(new Map<string,string>());

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionBrief[]>([]);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(initialDraft || "");
  const [loading, setLoading] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [editing,setEditing]=useState<{session:SessionBrief;anchor:HTMLButtonElement}|null>(null);
  const [filter, setFilter] = useState("");
  const {scrollRef,scrolled,jump} = useChatScroll(sessionId,loading);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const [more,setMore]=useState(false);
  const [paging,setPaging]=useState(false);
  const [moreSessions,setMoreSessions]=useState(false);
  const [matches,setMatches]=useState<SessionBrief[] | null>(null);
  const activeId=useRef(sessionId);
  const anchor=useRef<{id:string; height:number; top:number} | null>(null);
  const pageLock=useRef(false);
  const listLock=useRef(false);
  const listUrl="/api/agent/sessions?project="+encodeURIComponent(projectId)+"&limit="+SESSION_PAGE_SIZE;
  const loadSessions = useCallback(async () => {
    const list=await get<SessionBrief[]>(listUrl).catch(()=>{setFailure("无法载入会话列表，点此重试");return []});
    list.sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
    setSessions(prev=>[...list,...prev.filter(s=>!list.some(t=>t.id===s.id))]);
    setMoreSessions(list.length===SESSION_PAGE_SIZE);
    return list;
  },[listUrl]);

  useEffect(()=>{
    setMatches(null);
    if(!filter.trim())return;
    let alive=true;
    const timer=setTimeout(()=>get<SessionBrief[]>(listUrl+"&q="+encodeURIComponent(filter.trim()))
      .then(rows=>{if(alive)setMatches(rows)}).catch(()=>{}),220);
    return ()=>{alive=false;clearTimeout(timer)};
  },[filter,listUrl]);
  const loadMoreSessions=async()=>{
    const list=matches??sessions;
    if(!list.length || listLock.current || (!matches&&!moreSessions))return;
    listLock.current=true;
    const term=filter.trim();
    try{
      const next=await get<SessionBrief[]>(listUrl+"&before="+encodeURIComponent(list[list.length-1].id)+"&q="+encodeURIComponent(term));
      const add=(prev:SessionBrief[])=>[...prev,...next.filter(s=>!prev.some(t=>s.id===t.id))];
      if(matches)setMatches(prev=>prev===matches?add(prev):prev);
      else {setSessions(add);setMoreSessions(next.length===SESSION_PAGE_SIZE)}
    }catch{toast("历史会话加载失败","error")}finally{listLock.current=false}
  };

  useLayoutEffect(()=>{
    const a=anchor.current, el=scrollRef.current;
    if(!a || !el || a.id!==sessionId)return;
    el.scrollTop=a.top+el.scrollHeight-a.height;
    anchor.current=null;
  },[items,sessionId,scrollRef]);

  const older=async()=>{
    const el=scrollRef.current;
    if(!sessionId || !el || !items.length || !more || pageLock.current || loading)return;
    pageLock.current=true;
    setPaging(true);
    try {
      const page=await get<ChatPage>("/api/agent/sessions/"+sessionId+"?turns="+TURNS_PER_PAGE+"&before="+encodeURIComponent(items[0].id));
      if(activeId.current!==sessionId)return;
      const batch=page.session.items||[];
      anchor.current={id:sessionId,height:el.scrollHeight,top:el.scrollTop};
      setItems(list=>[...batch.filter(x=>!list.some(i=>i.id===x.id)),...list]);
      setMore(!!page.hasMore && batch.length>0);
    }catch(e){
      if(activeId.current===sessionId)toast((e as Error).message,"error");
    }finally{
      if(activeId.current===sessionId){pageLock.current=false;setPaging(false)}
    }
  };

  // pick the latest session for this scope
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailure("");
    setItems([]);
    setSessionId(null);
    setSessions([]);
    loadSessions().then((list) => {
      if (!alive) return;
      if (list.length && !initialDraft) setSessionId(list.find(s=>s.id===sessionStorage.getItem(scope))?.id ?? list[0].id);
      else setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [projectId, loadSessions,scope,reload]);

  // load + stream the active session
  useEffect(() => {
    activeId.current=sessionId;
    anchor.current=null;
    pageLock.current=false;
    setMore(false);
    setPaging(false);
    if (!sessionId) return;
    let alive = true;
    let initial=true;
    let connected=false;
    setLoading(true);
    setOffline(false);

    sessionStorage.setItem(scope,sessionId);
    let serial=0;
    let revision=0;
    let frame=0;
    let queue: StreamEvent[]=[];
    let changed=false;
    const flush=()=>{
      cancelAnimationFrame(frame);
      frame=0;
      if(!alive || !queue.length) return;
      const batch=queue;
      queue=[];
      setItems(items=>applyChatEvents(items,batch));
    };
    const sync=async()=>{
      flush();
      const request=++serial, at=revision;
      try {
        const r=await get<ChatPage>("/api/agent/sessions/"+sessionId+"?turns="+TURNS_PER_PAGE);
        if(!alive || request!==serial) return;
        flush();
        setFailure("");
        const fresh=r.session.items??[];
        if(initial){setMore(!!r.hasMore);initial=false}
        if(at===revision)setBusy(r.busy);
        const concurrent=at!==revision;
        setItems(list=>{
          if(!list.length)return fresh;
          const existing=new Map(list.map(i=>[i.id,i]));
          const next=fresh.map(i=>{
            const current=existing.get(i.id);
            if(!current || !concurrent) return i;
            if(current.streaming && i.text && i.text.length>(current.text?.length??0))return {...current,text:i.text};
            return current;
          });
          const ids=new Set(next.map(i=>i.id));
          const first=list.findIndex(i=>ids.has(i.id));
          if(first<0)return concurrent?[...next,...list]:[...list,...next];
          return [...list.slice(0,first),...next,...list.slice(first).filter(i=>!ids.has(i.id))];
        });
      } catch { if(alive) setFailure("读取对话失败，点此重试"); }
      finally { if(alive) setLoading(false); }
    };
    sync();
    const resume=()=>{if(!document.hidden) sync()};
    document.addEventListener("visibilitychange",resume);
    const unsub = subscribe(`/api/agent/sessions/${sessionId}/stream`, (ev) => {
      if (!alive) return;
      if (!ev.type) return;
      revision++;
      if (ev.type === "status") {
        flush();
        setBusy(!!ev.data.busy);
        if (!ev.data.busy) {
          loadSessions();
          if (changed) {
            changed=false;
            for(const key of ["project","overview","servers","alerts","delivery","repository-links"]) qc.invalidateQueries({queryKey:[key]});
          }
        }
        return;
      }
      if (ev.type === "item" && ev.data.tool?.status === "done" && (ev.data.tool?.name?.startsWith("ph_upsert_")||ev.data.tool?.name==="ph_set_topology"||ev.data.tool?.name==="ph_monitor_resource")) changed=true;
      if (ev.type === "delta" || (ev.type==="item" && ev.data.tool?.status==="running")) setBusy(true);
      if (ev.type==="item" || ev.type==="tool_progress" || ev.type==="delta") {
        queue.push(ev);
        if(!frame) frame=requestAnimationFrame(flush);
      }
    }, live=>{ if(alive){setOffline(!live); if(live){if(connected)sync();connected=true}} });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange",resume);
      unsub();
    };
  }, [sessionId, qc, loadSessions,scope]);

  const ensureSession = async () => {
    if (sessionId) return sessionId;
    const s = await post<{ id: string }>("/api/agent/sessions", { projectId });
    setSessionId(s.id);
    loadSessions();
    return s.id;
  };

  const send = async (msg?: string) => {
    const content = msg === "扫描本机 Docker" ? "扫描本机 Docker，列出运行状态和异常容器，只汇报结果，不接入项目。" : (msg ?? text);
    if (!content.trim() || posting || loading) return;
    setPosting(true);
    setText("");
    jump();
    try {
      const id = await ensureSession();
      await post("/api/agent/sessions/"+id+"/prompt", {text:content});
      loadSessions();
    } catch (e) {
      toast((e as Error).message, "error");
      setText(content);
    } finally {setPosting(false)}
  };
  const selectSession=(id:string)=>{
    if(posting || id===sessionId) return;
    if(sessionId) drafts.current.set(sessionId,text);
    setItems([]);setLoading(true);setBusy(false);
    setText(drafts.current.get(id) || "");
    setSessionId(id);
  };

  const updateSession=(title?:string)=>{
    if(!editing)return;
    const id=editing.session.id;
    setEditing(null);
    const update=(list:SessionBrief[])=>title===undefined ? list.filter(s=>s.id!==id) : list.map(s=>s.id===id?{...s,title}:s);
    setSessions(update);
    setMatches(prev=>prev&&update(prev));
    if(title!==undefined)return;
    drafts.current.delete(id);
    if(sessionId===id){
      const next=sessions.find(s=>s.id!==id);
      sessionStorage.removeItem(scope);
      setSessionId(next?.id??null);
      setText(next?drafts.current.get(next.id)||"":"");
      setItems([]);setMore(false);setBusy(false);setLoading(!!next);setFailure("");setOffline(false);
    }
    void loadSessions();
  };

  const newSession = async () => {
    try {
      const s = await post<{ id: string }>("/api/agent/sessions", { projectId });
      setShowHistory(false);
      setFilter("");
      selectSession(s.id);
      loadSessions();
      setTimeout(() => taRef.current?.focus(), 50);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const abort = () => sessionId && post(`/api/agent/sessions/${sessionId}/abort`).catch(()=>toast("停止失败，请检查连接","error"));

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 180) + "px";
  }, [text]);

  const [full,setFull]=useState(false);
  const nativeFull=useRef(false);
  const toggleFull=()=>{
    setFull(!full);
    // Wide layouts already show the permanent sidebar. Never open the
    // narrow history drawer as a side effect of entering fullscreen.
    setShowHistory(false);
    // Keep the iOS WebView in its window so iPadOS keeps reporting safe insets.
    if(!isIOS && !full && document.fullscreenEnabled && !document.fullscreenElement){
      nativeFull.current=true;
      document.documentElement.requestFullscreen().catch(()=>{nativeFull.current=false});
    }
  };
  useEffect(()=>{
    if(!full)return;
    const changed=()=>{if(nativeFull.current && !document.fullscreenElement)setFull(false)};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!e.defaultPrevented)setFull(false)};
    document.addEventListener("fullscreenchange",changed);
    window.addEventListener("keydown",key);
    return ()=>{
      document.removeEventListener("fullscreenchange",changed);
      window.removeEventListener("keydown",key);
      if(nativeFull.current && document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{});
      nativeFull.current=false;
    };
  },[full]);

  const suggestions = projectId ? PROJECT_SUGGEST : GLOBAL_SUGGEST;
  const locked=posting||loading;
  const turnStart=items.map(i=>i.role).lastIndexOf("user");
  const activeStep=busy && items[items.length-1]?.tool?.status==="running";
  const pending=busy && items.slice(turnStart+1).some(it=>it.ask && !it.ask.answered || it.form && !it.form.submitted);
  const engine=status?.engine==="omp" ? "oh-my-pi" : "内置引擎";
  const reuse=useCallback((value:string)=>{setText(value);taRef.current?.focus()},[]);
  const title=sessions.find(s=>s.id===sessionId)?.title || projectName || "新会话";

  const filtered = (matches??sessions).filter(s => (s.title || "新会话").toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className={cx("conversation", full && "chat-full", showHistory && "show-history")}>
      {editing && <SessionEditor key={editing.session.id} {...editing} close={()=>setEditing(null)} saved={updateSession}/>}
      {showHistory && <button className="history-shade" aria-label="关闭历史会话" onClick={() => setShowHistory(false)} />}
      <aside className="history-pane" aria-label="历史会话">
        <div className="row">
          <strong className="grow">历史会话</strong>
          <button className="btn ghost icon sm narrow-history" onClick={() => setShowHistory(false)} aria-label="收起会话列表"><X size={16} /></button>
        </div>
        <button className="btn primary" disabled={posting} onClick={newSession}><Plus size={15}/>新会话</button>
        <label className="project-search"><Search size={14}/>
          <input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="搜索历史会话" aria-label="搜索历史会话"/>
        </label>
        <div className="history-list" onScroll={e=>{const el=e.currentTarget;if(el.scrollTop+el.clientHeight>=el.scrollHeight-24)loadMoreSessions()}}>
          {filtered.length === 0 && <small className="muted">{filter ? "没有匹配的会话" : "还没有历史会话"}</small>}
          {filtered.map(s => (
            <div key={s.id} className="history-entry">
            <button title={s.title || "新会话"} aria-current={s.id === sessionId} onClick={() => {
              setShowHistory(false);
              selectSession(s.id);
            }}>
              <MessageSquare size={14} />
              <span>{s.title || "新会话"}</span>
              <small>{relTime(s.updatedAt)} · {s.turns == null ? s.items+" 条消息" : s.turns+" 轮对话"}</small>
            </button>
            <button className="history-edit" disabled={posting} aria-label={"管理会话 "+(s.title||"新会话")} title="重命名或删除" aria-haspopup="dialog" aria-expanded={editing?.session.id===s.id} onClick={e=>setEditing(editing?.session.id===s.id?null:{session:s,anchor:e.currentTarget})}><MoreHorizontal size={16}/></button>
            </div>
          ))}
          {(matches ? matches.length>=SESSION_PAGE_SIZE : moreSessions) && <button onClick={loadMoreSessions}><small>更多会话</small></button>}
        </div>
      </aside>
      <div className="chat">
      <div className="chat-head">
        <button className="btn ghost sm narrow-history show-sessions" onClick={() => setShowHistory(!showHistory)} aria-label={showHistory?"收起历史会话":"打开历史会话"}><History size={17}/>历史</button>
        <div className="chat-identity grow">
          <strong>{title}</strong>
          <small>{offline?"连接中断，正在重连…":busy?(pending?"等待你确认":"正在处理…"):projectName?"项目会话":"全局会话"} · {engine}</small>
        </div>
        <button className="btn ghost sm icon" title="同步会话" aria-label="同步会话" disabled={posting} onClick={()=>{setFailure("");setReload(n=>n+1)}}><RotateCw size={15}/></button>
        <button className="btn ghost sm icon narrow-history" disabled={posting} onClick={newSession} aria-label="新建会话"><Plus size={16}/></button>
        {!onClose && <button className="btn ghost sm icon" aria-label={full?"退出全屏":"全屏"} title={full?"退出全屏":"全屏"} onClick={toggleFull}>
          {full?<Minimize size={16}/>:<Maximize size={16}/>}
        </button>}
        {onClose && (
          <button className="btn ghost sm icon" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        )}
      </div>
      {failure && <button className="notice error" onClick={()=>setReload(n=>n+1)}>{failure}</button>}

      {settings && !settings.model && <Link className="notice" to="/settings">配置模型以开始对话 →</Link>}
      <div className="chat-scroll" ref={scrollRef} onScroll={e=>{if(e.currentTarget.scrollTop<=12)older()}} onWheel={e=>{if(e.deltaY<0 && e.currentTarget.scrollTop<=12)older()}}><div className="chat-transcript">
        {more && !loading && <button className="history-before" onClick={older} disabled={paging}>{paging?"加载中…":"加载更早的记录"}</button>}
        {loading ? (
          <ChatSkeleton/>
        ) : items.length === 0 ? (
          <div className="chat-welcome">
            <span><Terminal size={25}/></span>
            <h2>{projectName || "今天想查什么？"}</h2>
            <p>查看运行状况、定位异常，或告诉我需要接入哪个项目。</p>
            <div>{suggestions.map(s=><button key={s} disabled={locked} onClick={()=>send(s)}>{s}<ArrowUp size={14}/></button>)}</div>
          </div>
        ) : groupSteps(items).map(it=> Array.isArray(it)
          ? <AgentSteps key={it[0].id} items={it} busy={busy && items.indexOf(it[0])>turnStart}/>
          : <Item key={it.id} item={it} busy={busy && (it.role==="ask" || it.role==="form" || !!it.streaming)} sessionId={sessionId!} reuse={reuse}/>)}
        {(busy||posting) && <div style={{display: activeStep || items[items.length-1]?.streaming ? "none" : undefined}} className="chat-progress" role="status"><Loader2 size={14} className="spin"/>{pending?"等待你确认":posting ? "正在发送…" : "正在处理…"}</div>}
        </div>
      </div>
      <div className="composer">
        {scrolled && <button className="jump-end" onClick={jump}><ArrowDown size={15}/>回到底部</button>}
        <div className="composer-box">
          <textarea ref={taRef} rows={1} value={text} disabled={posting} aria-label="发送给 Agent"
            placeholder={busy?"补充说明或调整当前任务…":"发消息给 Agent…"}
            onChange={e=>setText(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&!matchMedia("(pointer: coarse)").matches){e.preventDefault();send()}}}/>
          <div className="composer-tools">
            <Link className="engine-link row" to="/settings"><Sparkles size={13}/>{settings?.model || engine}<ChevronDown size={12}/></Link>
            <span className="grow"/>
            {busy && <button className="btn icon stop-agent" onClick={abort} aria-label="停止" title="停止"><Square size={13} fill="currentColor"/></button>}
            {(!busy || !!text.trim()) && <button className="btn primary icon" onClick={()=>send()} disabled={locked||!text.trim()} aria-label="发送">{posting?<Loader2 className="spin" size={16}/>:<ArrowUp size={18}/>}</button>}
          </div>
        </div>

      </div>
      </div>
    </div>
  );
}
