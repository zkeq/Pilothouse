import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Square,
  Plus,
  ChevronDown,
  Loader2,
  Check,
  X,
  Terminal,
  KeyRound,
  ExternalLink,
  Copy,
  Info,
  AlertTriangle,
  Wrench,
  Sparkles,
  History,
  Brain,
  ServerCog,
} from "lucide-react";
import { get, post, subscribe } from "../lib/api";
import type { ChatItem, SessionBrief } from "../lib/types";
import { cx, relTime } from "../lib/format";
import { Markdown } from "./Markdown";
import { toast } from "./ui";

const TOOL_LABEL: Record<string, string> = {
  bash: "执行命令",
  read: "读取文件",
  write: "写入文件",
  edit: "编辑文件",
  grep: "搜索内容",
  find: "查找文件",
  ls: "列目录",
  web_search: "联网搜索",
  fetch: "抓取网页",
  task: "子任务",
  todo_write: "更新待办",
  ph_overview: "查看面板状态",
  ph_upsert_project: "创建/更新项目",
  ph_upsert_resource: "关联资源",
  ph_server_exec: "在服务器执行",
  ph_server_discover: "探查服务器",
  ph_upsert_collector: "配置采集器",
  ph_run_collector: "立即采集",
  ph_upsert_widget: "配置面板组件",
  ph_query_metrics: "查询指标",
  ph_push_metrics: "写入指标",
  ph_upsert_alert_rule: "配置告警规则",
  ph_memory: "项目记忆",
  ph_tasks: "查看业务任务",
  ph_upsert_action: "定义运维动作",
  ph_run_action: "执行运维动作",
  ph_notify: "推送通知",
  ph_delete: "删除对象",
};

function argSummary(name: string, args: any): string {
  if (!args || typeof args !== "object") return "";
  if (args.command) return String(args.command);
  if (name === "ph_upsert_widget") return `${args.title ?? ""} · ${args.type ?? ""}`;
  if (name === "ph_upsert_collector") return `${args.name ?? ""} · ${args.type ?? ""} · 每 ${args.interval_sec ?? 300}s`;
  if (name === "ph_upsert_resource") return `${args.kind ?? ""} · ${args.name ?? ""}`;
  if (name === "ph_upsert_project") return args.name ?? "";
  if (args.path) return String(args.path);
  if (args.pattern) return String(args.pattern);
  if (args.url) return String(args.url);
  const s = JSON.stringify(args);
  return s === "{}" ? "" : s.slice(0, 140);
}

function ToolCard({ item }: { item: ChatItem }) {
  const t = item.tool!;
  const summary = argSummary(t.name, t.args);
  const isCmd = t.name === "bash" || t.name === "ph_server_exec";
  return (
    <details className="tool-card">
      <summary>
        {t.status === "running" ? (
          <Loader2 size={13} className="spin" color="var(--accent)" />
        ) : t.status === "error" ? (
          <X size={13} color="var(--down)" />
        ) : (
          <Check size={13} color="var(--ok)" />
        )}
        {isCmd ? <Terminal size={13} /> : <Wrench size={13} />}
        <span style={{ color: "var(--text)" }}>{TOOL_LABEL[t.name] ?? t.name}</span>
        <span className="mono muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flex: 1, fontSize: 11.5 }}>
          {summary}
        </span>
      </summary>
      {t.args && Object.keys(t.args).length > 0 && <pre>{isCmd ? (t.args.server_id ? `[${t.args.server_id}] ` : "$ ") + t.args.command : JSON.stringify(t.args, null, 2)}</pre>}
      {t.result && <pre style={t.isError ? { color: "#f4a58f" } : undefined}>{t.result}</pre>}
    </details>
  );
}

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
            {q.question && q.question !== a.title && <div className="text2">{q.question}</div>}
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
            {!answered && (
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
          <button className="btn ghost sm icon" onClick={() => (navigator.clipboard?.writeText(l.userCode!), toast("已复制"))} aria-label="复制设备码">
            <Copy size={13} />
          </button>
        </div>
      )}
      <div className="row wrap">
        <a className="btn primary" href={l.url} target="_blank" rel="noreferrer">
          <ExternalLink size={14} /> 打开授权页面
        </a>
        <button className="btn sm" onClick={() => (navigator.clipboard?.writeText(l.url), toast("链接已复制"))}>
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

function Thinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button className="msg-thinking" style={{ background: "none", border: "none", borderLeft: "2px solid var(--line-2)", textAlign: "left", cursor: "pointer" }} onClick={() => setOpen(!open)}>
      <span className="row" style={{ gap: 6 }}>
        <Brain size={12} /> 思考过程 {open ? "" : "· 点击展开"}
      </span>
      {open && <div style={{ marginTop: 4 }}>{text}</div>}
    </button>
  );
}

function Item({ item, sessionId }: { item: ChatItem; sessionId: string }) {
  switch (item.role) {
    case "user":
      return <div className="msg-user">{item.text}</div>;
    case "assistant":
      return (
        <div className="msg-assistant">
          <Markdown text={item.text ?? ""} />
        </div>
      );
    case "thinking":
      return item.text ? <Thinking text={item.text} /> : null;
    case "tool":
      return item.tool ? <ToolCard item={item} /> : null;
    case "ask":
      return item.ask ? <AskCard item={item} sessionId={sessionId} /> : null;
    case "link":
      return item.link ? <LinkCard item={item} sessionId={sessionId} /> : null;
    case "form":
      return item.form ? <FormCard item={item} sessionId={sessionId} /> : null;
    case "notice":
      return (
        <div className={cx("notice", item.level)}>
          {item.level === "error" || item.level === "warning" ? <AlertTriangle size={14} style={{ flex: "none", marginTop: 2 }} /> : <Info size={14} style={{ flex: "none", marginTop: 2 }} />}
          <span>{item.text}</span>
        </div>
      );
  }
  return null;
}

const GLOBAL_SUGGEST = [
  "我有一台服务器要接入，帮我看看上面跑了哪些 Docker 容器",
  "安装 Cloudflare CLI 并授权，把我的站点 24 小时请求量加到首页",
  "接入腾讯云 EdgeOne，统计某个站点的访问人数和流量",
  "新建项目：前端在 EdgeOne，后端在服务器的 api 容器里，再经过 CDN",
  "我的业务每天有 10~20 个 skill 任务，帮我接入任务上报并在失败时推送",
];
const PROJECT_SUGGEST = [
  "检查一下这个项目现在是否正常：前端、后端、服务器逐个看",
  "读取项目里的运维文档，作为这个项目的记忆",
  "最近 24 小时流量有没有异常？",
  "服务器磁盘还够用多久？需要扩容吗？",
  "给首页这一行加一个最关键的指标",
];

export function AgentChat({ projectId = "", projectName, onClose, compactHead }: { projectId?: string; projectName?: string; onClose?: () => void; compactHead?: boolean }) {
  const qc = useQueryClient();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionBrief[]>([]);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const loadSessions = useCallback(async () => {
    const list = await get<SessionBrief[]>(`/api/agent/sessions?project=${projectId}`).catch(() => []);
    setSessions(list);
    return list;
  }, [projectId]);

  // pick the latest session for this scope
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setItems([]);
    setSessionId(null);
    loadSessions().then((list) => {
      if (!alive) return;
      if (list.length) setSessionId(list[0].id);
      else setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [projectId, loadSessions]);

  // load + stream the active session
  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    setLoading(true);
    get<{ session: { items: ChatItem[] }; busy: boolean }>(`/api/agent/sessions/${sessionId}`)
      .then((r) => {
        if (!alive) return;
        setItems(r.session.items ?? []);
        setBusy(r.busy);
      })
      .catch((e) => toast(e.message, "error"))
      .finally(() => alive && setLoading(false));
    const unsub = subscribe(`/api/agent/sessions/${sessionId}/stream`, (ev) => {
      if (ev.type === "item") {
        const it = ev.data as ChatItem;
        setItems((list) => {
          const i = list.findIndex((x) => x.id === it.id);
          if (i >= 0) {
            const copy = list.slice();
            copy[i] = it;
            return copy;
          }
          return [...list, it];
        });
        if (it.role === "tool" && it.tool?.status !== "running" && it.tool?.name?.startsWith("ph_")) {
          // the agent changed something: refresh dashboards
          qc.invalidateQueries();
        }
      } else if (ev.type === "delta") {
        const { id, text: d } = ev.data as { id: string; text: string };
        setItems((list) => list.map((x) => (x.id === id ? { ...x, text: (x.text ?? "") + d } : x)));
      } else if (ev.type === "status") {
        setBusy(!!ev.data.busy);
        if (!ev.data.busy) qc.invalidateQueries();
      }
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [sessionId, qc]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, busy]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const ensureSession = async () => {
    if (sessionId) return sessionId;
    const s = await post<{ id: string }>("/api/agent/sessions", { projectId });
    setSessionId(s.id);
    loadSessions();
    return s.id;
  };

  const send = async (msg?: string) => {
    const content = (msg ?? text).trim();
    if (!content) return;
    setText("");
    stick.current = true;
    try {
      const id = await ensureSession();
      await post(`/api/agent/sessions/${id}/prompt`, { text: content });
    } catch (e) {
      toast((e as Error).message, "error");
      setText(content);
    }
  };

  const newSession = async () => {
    try {
      const s = await post<{ id: string }>("/api/agent/sessions", { projectId });
      setItems([]);
      setBusy(false);
      setSessionId(s.id);
      loadSessions();
      setTimeout(() => taRef.current?.focus(), 50);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const abort = () => sessionId && post(`/api/agent/sessions/${sessionId}/abort`).catch(() => {});

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 180) + "px";
  }, [text]);

  const suggestions = projectId ? PROJECT_SUGGEST : GLOBAL_SUGGEST;
  const lastIsUser = items.length > 0 && items[items.length - 1].role === "user";

  return (
    <div className="chat">
      <div className="chat-head">
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="display" style={{ fontWeight: 600, fontSize: 15 }}>
            {projectName ? `${projectName} · Agent` : "运维 Agent"}
          </div>
          {!compactHead && (
            <div className="muted" style={{ fontSize: 11.5 }}>
              {projectName ? "已载入此项目的资源、规则与记忆" : "接入资源、安装 CLI、配置面板都在这里完成"}
            </div>
          )}
        </div>
        <div style={{ position: "relative" }}>
          <button className="btn ghost sm" onClick={() => setShowHistory(!showHistory)} aria-label="历史会话">
            <History size={14} />
            <ChevronDown size={12} />
          </button>
          {showHistory && (
            <div className="panel" style={{ position: "absolute", right: 0, top: 32, zIndex: 20, width: 280, maxHeight: 340, overflow: "auto", padding: 4, boxShadow: "0 16px 40px rgba(0,0,0,.5)" }} onMouseLeave={() => setShowHistory(false)}>
              {sessions.length === 0 && <div className="muted" style={{ padding: 10, fontSize: 12.5 }}>还没有历史会话</div>}
              {sessions.map((s) => (
                <button
                  key={s.id}
                  className="btn ghost"
                  style={{ width: "100%", justifyContent: "space-between", height: "auto", padding: "8px 10px", background: s.id === sessionId ? "var(--panel-2)" : undefined }}
                  onClick={() => {
                    setSessionId(s.id);
                    setShowHistory(false);
                  }}
                >
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textAlign: "left" }}>{s.title || "新会话"}</span>
                  <span className="muted" style={{ fontSize: 11, flex: "none" }}>
                    {relTime(s.updatedAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="btn ghost sm" onClick={newSession} aria-label="新会话">
          <Plus size={14} />
          <span className="hide-sm">新会话</span>
        </button>
        {onClose && (
          <button className="btn ghost sm icon" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        {loading ? (
          <div className="stack">
            <div className="skel" style={{ height: 18, width: "60%" }} />
            <div className="skel" style={{ height: 60 }} />
          </div>
        ) : items.length === 0 ? (
          <div style={{ margin: "auto 0", padding: "20px 4px" }}>
            <div className="display" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2 }}>
              {projectId ? "问点什么，或者交给我去查。" : "说说你想接入什么。"}
            </div>
            <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
              {projectId
                ? "我能直接看这个项目的前端、后端、服务器和容器，按项目记忆里的规则排障和重启。"
                : "我会安装需要的 CLI、给你授权链接、连上服务器找出容器，然后把采集和面板配置好。"}
            </p>
            <div className="stack" style={{ gap: 6, marginTop: 16 }}>
              {suggestions.map((s) => (
                <button key={s} className="opt" onClick={() => send(s)}>
                  <Sparkles size={13} color="var(--accent)" style={{ marginTop: 3, flex: "none" }} />
                  <span>{s}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          items.map((it) => <Item key={it.id} item={it} sessionId={sessionId!} />)
        )}
        {busy && (lastIsUser || items[items.length - 1]?.role === "tool") && (
          <div className="row muted" style={{ fontSize: 12.5, gap: 8 }}>
            <Loader2 size={14} className="spin" color="var(--accent)" /> 正在处理…
          </div>
        )}
      </div>
      <div className="composer">
        {items.length > 0 && !busy && (
          <div className="suggest">
            {suggestions.slice(0, 3).map((s) => (
              <button key={s} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <div className="composer-box">
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            placeholder={busy ? "Agent 正在执行，发送的消息会作为补充指令…" : "描述你想做的事，Enter 发送，Shift+Enter 换行"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy && !text ? (
            <button className="btn icon" onClick={abort} aria-label="停止" title="停止">
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button className="btn primary icon" onClick={() => send()} disabled={!text.trim()} aria-label="发送">
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
