import { FieldsSkeleton, RowsSkeleton } from "../components/Skeletons";
import { BoardStudio } from "../components/WidgetStudio";
import { ServerUpdate } from "../components/ServerUpdate";
import { clientVersion, clientZoom, setClientZoom, watchZoom, maxZoom, isIOS } from "../lib/native";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ZoomIn, Minus, Compass, BookOpen } from "lucide-react";
import { useLocation, useNavigate, useOutletContext } from "react-router-dom";
import type { GuideControls } from "../components/SetupGuide";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, BellRing, Cpu, Download, Loader2, LogOut, Pencil, Plus, RefreshCw, Send, Trash2, Check, ChevronDown, Link2 } from "lucide-react";
import { useAgentStatus, useChannels, useSettings, useInvalidate, useOverview } from "../lib/queries";
import { del, patch, post } from "../lib/api";
import { activeConnection, addConnection, setActive } from "../lib/conn";
import { relTime, cx, usageBucketLabel } from "../lib/format";
import { Field, Modal, Toggle, toast } from "../components/ui";
import { usageBucketOptions, type Settings, type Channel } from "../lib/types";
import { ScriptFields, defaultScript, secretChanges, type Binding } from "../components/ScriptFields";

function ClientScale() {
  const scale = useSyncExternalStore(watchZoom, clientZoom);
  return <Section icon={<ZoomIn size={18}/>} title="界面缩放" desc="仅保存在本机，调整后立即生效">
    <div className="row" style={{flexWrap:"wrap",gap:10}}>
      <button className="btn icon" aria-label="缩小" disabled={scale <= 80} onClick={()=>setClientZoom(scale-10)}><Minus size={16}/></button>
      <output className="mono" style={{minWidth:"5ch",textAlign:"center"}}>{scale}%</output>
      <button className="btn icon" aria-label="放大" disabled={scale >= maxZoom} onClick={()=>setClientZoom(scale+10)}><Plus size={16}/></button>
      <button className="btn" disabled={scale === 100} onClick={()=>setClientZoom(100)}>恢复 100%</button>
    </div>
  </Section>;
}

function Section({ id, icon, title, desc, children }: { id?: string; icon: ReactNode; title: string; desc?: string; children: ReactNode }) {
  const guide = useOutletContext<GuideControls>();
  return (
    <section id={id} className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-head" style={{ paddingTop: 16 }}>
        <div className="row" style={{ gap: 10 }}>
          <span style={{ color: "var(--accent)" }}>{icon}</span>
          <div>
            <div className="display" style={{ fontWeight: 600, fontSize: 16 }}>
              {title}
            </div>
            {desc && <div className="muted" style={{ fontSize: 12.5 }}>{desc}</div>}
          </div>
        </div>
      </div>
      <div className="panel-body" style={{ paddingTop: 16 }}>
        {children}
        {id && guide.paused && location.hash === "#" + id &&
          <button className="btn guide-back" onClick={guide.open}><Compass size={15}/>返回引导</button>}
      </div>
    </section>
  );
}

type ModelProtocol = NonNullable<Settings["modelProtocol"]>;
const modelProtocols = {
  openai: { name: "OpenAI 兼容", path: "/chat/completions", version: "/v1" },
  responses: { name: "OpenAI Responses", path: "/responses", version: "/v1" },
  anthropic: { name: "Anthropic 兼容", path: "/v1/messages", version: "" },
  gemini: { name: "Gemini", path: "/v1beta/models/…:generateContent", version: "/v1beta" },
} as const;
const endpoint = (url: string) => url.trim().replace(/\/+$/, "").replace(/\/v1$/, "");

function ModelSection() {
  const { data, error } = useSettings();
  if (!data && error) return <div className="notice error">{error.message}</div>;
  if (!data) return <FieldsSkeleton/>;
  return <ModelForm key={JSON.stringify([data.modelProtocol, data.modelBaseUrl, data.model])} saved={data} />;
}

function ModelForm({ saved }: { saved: Settings }) {
  const inv = useInvalidate();
  const initial = saved.modelProtocol ?? "openai";
  const [protocol, setProtocol] = useState<ModelProtocol>(initial);
  const [base, setBase] = useState(saved.modelBaseUrl);
  const [key, setKey] = useState("");
  const [model, setModel] = useState(saved.model);
  const [thinking, setThinking] = useState(saved.thinkingLevel || "medium");
  const [models, setModels] = useState<string[]>(saved.models ?? []);
  const [expanded, setExpanded] = useState(false);
  const [q, setQ] = useState("");
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const drafts = useRef<Partial<Record<ModelProtocol, {base: string; key: string; model: string; models: string[]}>>>({});
  const hasKey = saved.hasApiKey && endpoint(base) === endpoint(saved.modelBaseUrl);
  const busy = fetching || saving;
  const unsupported = protocol !== "openai" && !saved.modelProtocol;
  const selected = modelProtocols[protocol];
  const filtered = models.filter((m) => m.toLowerCase().includes(q.trim().toLowerCase()));

  function resetList(list: string[] = []) {
    setModels(list);
    setQ("");
    setExpanded(false);
    setErr("");
  }

  function chooseProtocol(next: ModelProtocol) {
    if (next === protocol) return;
    drafts.current[protocol] = { base, key, model, models };
    const draft = drafts.current[next];
    setProtocol(next);
    setBase(draft?.base ?? "");
    setKey(draft?.key ?? "");
    setModel(draft?.model ?? "");
    resetList(draft?.models);
  }

  async function discover() {
    setErr("");
    setFetching(true);
    try {
      const r = await post<{ models: string[]; baseUrl: string }>("/api/settings/models/discover", {
        modelProtocol: protocol, baseUrl: base.trim(), apiKey: key.trim(),
      });
      setModels(r.models);
      setQ("");
      setExpanded(true);
      if (r.baseUrl) setBase(r.baseUrl);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFetching(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      await patch("/api/settings", {
        modelProtocol: protocol, modelBaseUrl: base.trim(), ...(key.trim() ? { modelApiKey: key.trim() } : {}),
        model: protocol === "gemini" ? model.trim().replace(/^models\//, "") : model.trim(), models, thinkingLevel: thinking,
      });
      drafts.current = {};
      setKey("");
      setExpanded(false);
      setErr("");
      inv("settings", "agent-status");
      toast("模型配置已保存，下一条消息起生效");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack model-config">
      <div className="model-protocol" role="group" aria-label="接口协议">
        {(Object.keys(modelProtocols) as ModelProtocol[]).map((p) => (
          <button type="button" key={p} aria-pressed={protocol === p} disabled={busy} onClick={() => chooseProtocol(p)}>
            {modelProtocols[p].name}
          </button>
        ))}
      </div>
      {unsupported && <div className="notice">当前服务端需要更新才能使用 {selected.name} 协议。</div>}
      <div className="model-fields">
        <Field label="接口地址 · Base URL" hint={`无需填写 ${selected.path}`}>
          <input className="input mono" aria-label="接口地址" type="url" autoCapitalize="off" spellCheck={false}
            value={base} disabled={busy} onChange={(e) => { setBase(e.target.value); resetList(); }}
            placeholder={`https://api.example.com${selected.version}`} />
        </Field>
        <Field label="API Key" hint={hasKey ? "留空沿用已保存的密钥" : "密钥仅保存在你的服务端"}>
          <input className="input mono" type="password" aria-label="API Key" autoComplete="new-password" disabled={busy}
            value={key} onChange={(e) => { setKey(e.target.value); resetList(); }}
            placeholder={hasKey ? "••••••••" : "填写此接口的密钥"} />
        </Field>
        <Field label="模型 ID">
          <div className="model-id">
            <input className="input mono" aria-label="模型 ID" value={model} disabled={saving} spellCheck={false} autoCapitalize="off"
              onChange={(e) => setModel(e.target.value)} placeholder="手动输入或从列表选择" />
            {models.length > 0 && (
              <button className="btn icon ghost" aria-label="选择模型" aria-expanded={expanded} disabled={busy}
                onClick={() => { setExpanded(!expanded); setQ(""); }}><ChevronDown size={15} /></button>
            )}
          </div>
        </Field>
        <Field label="思考强度">
          <select className="select" aria-label="思考强度" value={thinking} disabled={saving} onChange={(e) => setThinking(e.target.value)}>
            <option value="off">关闭</option>
            <option value="low">低</option>
            <option value="medium">中</option>
            <option value="high">高</option>
          </select>
        </Field>
      </div>
      {expanded && models.length > 0 && (
        <div className="model-options">
          <div className="row">
            <span className="muted">可用模型 · {models.length}</span>
            {models.length > 8 && <input className="input" type="search" value={q} aria-label="搜索模型" onChange={(e) => setQ(e.target.value)} placeholder="搜索模型" />}
          </div>
          <div className="model-list">
            {filtered.map((m) => (
              <button key={m} className="mono" type="button" aria-pressed={model === m} disabled={busy}
                onClick={() => { setModel(m); setExpanded(false); }}>
                {m}{model === m && <Check size={14} />}
              </button>
            ))}
            {filtered.length === 0 && <span className="muted">没有匹配的模型</span>}
          </div>
        </div>
      )}
      {err && <div className="notice error" role="alert">{err}</div>}
      <div className="row wrap model-actions">
        <button className="btn primary" onClick={save} disabled={busy || unsupported || !base.trim() || !model.trim()}>
          {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />} 保存模型配置
        </button>
        <button className="btn" onClick={discover} disabled={busy || unsupported || !base.trim()}>
          {fetching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} 获取可用模型
        </button>
      </div>
    </div>
  );
}

function EngineSection() {
  const { data: s, error: settingsError } = useSettings();
  const [starting, setStarting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const { data: st, refetch, error: statusError } = useAgentStatus(waiting);
  const inv = useInvalidate();
  const [mirror, setMirror] = useState(true);
  useEffect(() => {
    if (!st || starting) return;
    if (st.installing) setWaiting(true);
    else if (waiting) {
      setWaiting(false);
      if (st.exitErr || st.probeError) toast("安装失败：" + (st.probeError || st.exitErr), "error");
      else if (st.ompPath) toast("oh-my-pi 已安装");
    }
  }, [st, waiting, starting]);
  const install = async () => {
    setStarting(true);
    try {
      await post("/api/agent/install", { mirror });
      await refetch({ throwOnError: true });
      setWaiting(true);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setStarting(false);
    }
  };
  const upd = async (body: any) => {
    await patch("/api/settings", body).catch((e) => toast(e.message, "error"));
    inv("settings", "agent-status");
  };
  if (!s && settingsError) return <div className="notice error">{settingsError.message}</div>;
  if (!st && statusError) return <div className="notice error">{statusError.message}</div>;
  if (!s || !st) return <RowsSkeleton count={2}/>;
  return (
    <div className="stack">
      <div className="row wrap" style={{ gap: 10 }}>
        <span className={cx("pill", st.ompPath && !st.probeError ? "ok" : "warn")}>{st.probeError ? "oh-my-pi 启动失败" : st.ompPath ? "oh-my-pi 已安装" : "oh-my-pi 未安装"}</span>
        <span className="pill accent">当前引擎：{st.engine === "omp" ? "oh-my-pi" : "内置"}</span>
        {st.ompVersion && <span className="chip mono">{st.ompVersion}</span>}
        {st.ompPath && <span className="muted mono" style={{ fontSize: 11.5 }}>{st.ompPath}</span>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <Field label="引擎" hint="自动：装了 oh-my-pi 就用它，否则用内置引擎">
          <select className="select" value={s.engine} onChange={(e) => upd({ engine: e.target.value })}>
            <option value="auto">自动</option>
            <option value="omp">oh-my-pi</option>
            <option value="builtin">内置引擎</option>
          </select>
        </Field>
        <Field label="命令审批" hint={s.approvalMode === "yolo" ? "自动执行已开启。Agent 可直接在本机和已连接的服务器上执行命令、修改配置。" : "内置引擎的任意 Shell 命令均按可写操作处理。"}>
          <select className="select" value={s.approvalMode} onChange={(e) => {
              const approvalMode = e.target.value;
              if (approvalMode !== "yolo" || confirm("允许 Agent 在本机和已连接的服务器上自动执行命令及修改配置？")) upd({ approvalMode });
            }}>
            <option value="yolo">自动执行（高风险）</option>
            <option value="write">修改类操作需确认</option>
            <option value="always-ask">每条命令都确认（推荐）</option>
          </select>
        </Field>
      </div>
      <div className="row wrap">
        <button className="btn" onClick={install} disabled={starting || st.installing}>
          {starting || st.installing ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {st.ompPath ? "更新 oh-my-pi" : "安装 oh-my-pi"}
        </button>
        <label className="row" style={{ gap: 8, fontSize: 13 }}>
          <Toggle on={mirror} onChange={setMirror} label="国内镜像" /> 使用国内镜像
        </label>
      </div>
      {!st.installing && st.probeError && <div className="notice error">{st.probeError}</div>}
      {(st.installing || st.log) && <div className="code-block" style={{ maxHeight: 220, fontSize: 11 }}>{st.log || "启动中…"}</div>}
    </div>
  );
}

const CHANNEL_TYPES: Record<string, { label: string; fields: { key: string; label: string; placeholder?: string }[]; hint?: string }> = {
  script: { label: "自定义通知 · JavaScript", fields: [], hint: "新建渠道默认关闭。保存后可先预演，再单独测试。" },
  bark: { label: "Bark（iOS 推送）", fields: [{ key: "key", label: "Device Key", placeholder: "Bark App 里的 key" }, { key: "server", label: "服务器（可选）", placeholder: "https://api.day.app" }], hint: "严重告警会以「时效性通知」响铃" },
  feishu: { label: "飞书机器人", fields: [{ key: "webhook", label: "Webhook 地址", placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/…" }] },
  dingtalk: { label: "钉钉机器人", fields: [{ key: "webhook", label: "Webhook 地址", placeholder: "https://oapi.dingtalk.com/robot/send?access_token=…" }], hint: "关键词安全设置请包含「Pilothouse」或项目名" },
  wecom: { label: "企业微信机器人", fields: [{ key: "webhook", label: "Webhook 地址", placeholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" }] },
  serverchan: { label: "Server 酱（微信）", fields: [{ key: "sendKey", label: "SendKey" }] },
  pushplus: { label: "PushPlus（微信）", fields: [{ key: "token", label: "Token" }] },
  telegram: { label: "Telegram", fields: [{ key: "botToken", label: "Bot Token" }, { key: "chatId", label: "Chat ID" }, { key: "apiBase", label: "API 地址（可选，可填反代）", placeholder: "https://api.telegram.org" }] },
  ntfy: { label: "ntfy", fields: [{ key: "topic", label: "Topic" }, { key: "server", label: "服务器（可选）", placeholder: "https://ntfy.sh" }, { key: "token", label: "Token（可选）" }] },
  webhook: { label: "通用 Webhook", fields: [{ key: "url", label: "URL" }, { key: "authorization", label: "Authorization 头（可选）" }], hint: "POST JSON {title, message, source, at}" },
};

function AddChannel({ channel, onClose }: { channel?: Channel; onClose: () => void }) {
  const inv = useInvalidate();
  const { data } = useOverview();
  const [type, setType] = useState(channel?.type ?? "script");
  const [name, setName] = useState(channel?.name ?? "");
  const [projectId, setProject] = useState(channel?.projectId ?? "");
  const [cfg, setCfg] = useState<Record<string, string>>(channel?.config ?? defaultScript);
  const [bindings, setBindings] = useState<Binding[]>(() => Object.keys(channel?.secrets ?? {}).map(key => ({ key, value: "", saved: true })));
  const [sev, setSev] = useState(channel?.minSeverity ?? "warning");
  const [saving, setSaving] = useState(false);
  const script = type === "script";
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const input = { type, name: name.trim() || CHANNEL_TYPES[type].label, projectId, config: cfg, minSeverity: sev,
        secrets: script ? secretChanges(bindings, channel?.secrets) : undefined };
      if (channel) await patch(`/api/channels/${channel.id}`, input);
      else await post("/api/channels", input);
      inv("channels");
      onClose();
      toast(!channel && script ? "已保存，渠道暂未启用" : "已保存通知渠道");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };
  const def = CHANNEL_TYPES[type];
  return (
    <Modal
      title={channel ? "编辑通知渠道" : "添加通知渠道"}
      wide={script}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={saving} onClick={save}>
            {saving ? "保存中…" : "保存渠道"}
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="类型">
          <select className="select" disabled={!!channel} value={type} onChange={(e) => {
            setType(e.target.value);
            setCfg(e.target.value === "script" ? defaultScript : {});
            setBindings([]);
          }}>
            {Object.entries(CHANNEL_TYPES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="名称">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={def.label} />
        </Field>
        <Field label="关联项目">
          <select className="select" value={projectId} onChange={e => setProject(e.target.value)}>
            <option value="">所有项目</option>
            {data?.projects?.map(({project}) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </Field>
        {def.fields.map((f) => (
          <Field key={f.key} label={f.label}>
            <input className="input mono" value={cfg[f.key] ?? ""} onChange={(e) => setCfg({ ...cfg, [f.key]: e.target.value })} placeholder={f.placeholder} />
          </Field>
        ))}
        <Field label="推送级别" hint={def.hint}>
          <select className="select" value={sev} onChange={(e) => setSev(e.target.value)}>
            <option value="info">全部（含恢复通知、授权提醒）</option>
            <option value="warning">警告及以上</option>
            <option value="critical">仅严重</option>
          </select>
        </Field>
        {script && <ScriptFields config={cfg} onChange={setCfg} locked={!!Object.keys(channel?.secrets ?? {}).length} bindings={bindings} setBindings={setBindings} />}
      </div>
    </Modal>
  );
}

function ChannelsSection() {
  const { data, isLoading, error } = useChannels();
  const inv = useInvalidate();
  const [editing, setEditing] = useState<Channel | "new" | null>(null);
  const [busy, setBusy] = useState("");
  const { data: overview } = useOverview();
  const test = async (channel: Channel, preview: boolean) => {
    if (busy || (!preview && !confirm(`向「${channel.name}」发送一条真实测试通知？即使渠道关闭也会发送，可能产生费用。`))) return;
    setBusy(channel.id);
    try {
      const result = await post<{ sent?: boolean; skipped?: boolean; preview?: boolean; demo?: boolean; method?: string }>(`/api/channels/${channel.id}/test${preview ? "?preview=1" : ""}`);
      if (result.demo) toast("演示模式不执行脚本，也不会发出通知");
      else if (result.skipped) toast("脚本选择跳过本次通知");
      else if (result.preview) toast(`预演通过 · 已构造 ${result.method} 请求，未发送`);
      else if (result.sent || channel.type !== "script") toast("服务商已受理测试请求");
      else toast("服务商未确认受理", "error");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy("");
      inv("channels");
    }
  };
  if (!data && error) return <div className="notice error">{error.message}</div>;
  if (isLoading) return <RowsSkeleton count={1}/>;
  return (
    <div className="stack">
      {data?.length ? (
        <div className="panel" style={{ background: "var(--bg-2)" }}>
          {data.map((c) => (
            <div className="list-item" key={c.id} style={{ flexWrap: "wrap" }}>
              <BellRing size={15} color={c.enabled ? "var(--accent)" : "var(--faint)"} />
              <div className="grow" style={{ minWidth: 180 }}>
                <div>{c.name}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {CHANNEL_TYPES[c.type]?.label ?? c.type} · {c.minSeverity === "critical" ? "仅严重" : c.minSeverity === "info" ? "全部" : "警告及以上"}
                  {c.projectId && ` · ${overview?.projects?.find(row => row.project.id === c.projectId)?.project.name ?? "指定项目"}`}
                  {c.lastSentAt && ` · 上次推送 ${relTime(c.lastSentAt)}`}
                </div>
                {c.lastError && <div style={{ color: "var(--down)", fontSize: 12 }}>{c.lastError}</div>}
              </div>
              <button className="btn sm" onClick={() => setEditing(c)}><Pencil size={12} /> 编辑</button>
              {c.type === "script" && <button className="btn sm" disabled={!!busy} onClick={() => test(c, true)}>预演</button>}
              <button className="btn sm" disabled={!!busy} onClick={() => test(c, false)}>
                <Send size={12} /> 测试
              </button>
              <Toggle on={c.enabled} onChange={async (v) => {
                try { await patch(`/api/channels/${c.id}`, { enabled: v }); inv("channels"); }
                catch (e) { toast((e as Error).message, "error"); }
              }} label="启用" />
              <button
                className="btn ghost sm icon"
                aria-label="删除"
                onClick={async () => {
                  if (!confirm(`删除渠道「${c.name}」？`)) return;
                  await del(`/api/channels/${c.id}`);
                  inv("channels");
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="muted" style={{ fontSize: 13 }}>
          还没有通知渠道。不在电脑旁时，告警、任务失败和需要你授权的链接都会推送到这里。
        </div>
      )}
      <div>
        <button className="btn" onClick={() => setEditing("new")}>
          <Plus size={14} /> 添加渠道
        </button>
      </div>
      {editing && <AddChannel channel={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function GlobalMemorySection() {
  const { data, refetch } = useSettings();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const saved = data?.globalMemory;
  if (saved === undefined) return null;
  const text = draft?.text ?? saved;
  const count = Array.from(text).length;
  const stale = draft !== null && draft.base !== saved;
  async function save() {
    if (!draft || stale || saving) return;
    setSaving(true);
    try {
      const next = await patch<Settings>("/api/settings", { globalMemory: draft.text, previousGlobalMemory: draft.base });
      if (next.globalMemory === undefined) throw new Error("请升级服务端后再保存全局记忆");
      await qc.cancelQueries({ queryKey: ["settings"] });
      qc.setQueryData(["settings"], next);
      setDraft(null);
      toast("全局记忆已保存，下一轮对话生效");
    } catch (e) {
      toast((e as Error).message, "error");
      void refetch();
    } finally {
      setSaving(false);
    }
  }
  return (
    <Section id="global-memory" icon={<BookOpen size={18}/>} title="全局记忆" desc="所有项目和全局会话共享，下一轮对话生效。项目记忆单独保留。">
      <div className="stack" style={{ gap: 10 }}>
        <textarea aria-label="全局记忆" className="input" rows={5} style={{ height: "auto", lineHeight: 1.7, resize: "vertical" }}
          placeholder="写下所有项目都要遵守的运维习惯，请勿填写密钥或密码"
          value={text} disabled={saving}
          onChange={e => setDraft({ base: draft?.base ?? saved, text: e.target.value })} />
        <div className="muted" style={{ fontSize: 13 }}>也可以直接对 Agent 说「全局记住，排查问题先看最近一次发布」。记忆会发给模型，请勿填写密钥。</div>
        {stale && <div className="notice">其他会话已更新全局记忆。请先复制要保留的内容，再加载最新记忆。</div>}
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <button className="btn primary" disabled={saving || stale || text.trim() === saved || count > 4000} onClick={save}>
            <Check size={14}/> 保存全局记忆
          </button>
          {draft && <button className="btn ghost" disabled={saving} onClick={() => setDraft(null)}>{stale ? "加载最新记忆" : "取消"}</button>}
          <span className="mono" style={{ marginLeft: "auto", color: count > 4000 ? "var(--warn)" : "var(--muted)", fontSize: 12 }}>{count} / 4000</span>
        </div>
      </div>
    </Section>
  );
}

function GeneralSection() {
  const { data: s, error } = useSettings();
  const inv = useInvalidate();
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  // A background settings refresh must not replace a newer edit.
  const [draft, setV] = useState<Pick<Settings, "instanceName" | "publicUrl" | "defaultInterval" | "usageCurve" | "usageBucketMinutes"> | null>(null);
  if (!s && error) return <div className="notice error">{error.message}</div>;
  if (!s) return <FieldsSkeleton/>;
  const v = draft ?? { instanceName: s.instanceName, publicUrl: s.publicUrl, defaultInterval: s.defaultInterval, usageCurve: s.usageCurve ?? "cumulative", usageBucketMinutes: s.usageBucketMinutes ?? 5 };
  return (
    <div className="stack">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <Field label="实例名称">
          <input className="input" value={v.instanceName} onChange={(e) => setV({ ...v, instanceName: e.target.value })} />
        </Field>
        <Field label="对外地址" hint={`用于生成任务上报地址。检测到：${s.detectedUrl}`}>
          <input className="input mono" value={v.publicUrl} onChange={(e) => setV({ ...v, publicUrl: e.target.value })} placeholder={s.detectedUrl} />
        </Field>
        <Field label="流量与请求数曲线" hint="合并周期只调整折线。首页 24 小时视图按小时显示流量柱，7 天和 30 天视图按天统计。采集频率不变。">
          <div className="arch-switch curve-setting" role="group" aria-label="流量与请求数曲线">
            {(["cumulative","interval"] as const).map(mode =>
              <button key={mode} aria-pressed={v.usageCurve===mode} onClick={()=>setV({...v,usageCurve:mode})}>
                {mode==="interval"?"分时":"累计"}
              </button>)}
          </div>
          {v.usageCurve==="interval" ? (
            <div className="usage-period">
              <span className="muted" style={{fontSize:12}}>合并周期</span>
              <div className="arch-switch curve-setting" role="group" aria-label="分时合并周期">
                {usageBucketOptions.map(minutes=>
                  <button type="button" key={minutes} aria-pressed={v.usageBucketMinutes===minutes}
                    onClick={()=>setV({...v,usageBucketMinutes:minutes})}>{usageBucketLabel(minutes)}</button>)}
              </div>
            </div>
          ) : null}
        </Field>
        <Field label="默认采集周期" hint="新建采集器时使用，可在采集器上单独调整">
          <select className="select" value={v.defaultInterval} onChange={(e) => setV({ ...v, defaultInterval: Number(e.target.value) })}>
            {[60, 120, 300, 600, 900, 1800, 3600].map((x) => (
              <option key={x} value={x}>
                {x < 3600 ? `${x / 60} 分钟` : "1 小时"}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div>
        <button
          className="btn primary"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              const saved = await patch<Settings>("/api/settings", v);
              await qc.cancelQueries({queryKey:["settings"]});
              qc.setQueryData(["settings"], saved);
              setV(current => current === v ? null : current);
              // Don't flash bars from the old bucket size when returning home.
              if (s.usageCurve !== saved.usageCurve || s.usageBucketMinutes !== saved.usageBucketMinutes) {
                qc.removeQueries({queryKey:["overview"],type:"inactive"});
              }
              inv("overview","project");
              toast("已保存");
            } catch(e) { toast((e as Error).message,"error") }
            finally { setSaving(false); }
          }}
        >
          <Check size={14} /> 保存
        </button>
      </div>
    </div>
  );
}

function ConnectionSection() {
  const c = activeConnection();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: s } = useSettings();
  const disconnect = () => {
    setActive(null);
    qc.clear();
    window.dispatchEvent(new Event("ph-connection"));
    nav("/connect");
  };
  const rotate = async () => {
    if (!c || c.kind === "demo") return;
    if (!confirm("生成新连接密钥后，其他设备需要重新连接，所有外置 Agent 密钥将同时撤销。继续？")) return;
    try {
      const r = await post<{ token: string }>("/api/settings/rotate-token");
      addConnection({ name: c.name, url: c.url, token: r.token });
      toast("密钥已更新，本设备已自动切换");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <div className="stack">
      <dl className="kv">
        <dt>名称</dt>
        <dd>{c?.name}</dd>
        <dt>地址</dt>
        <dd className="mono">{c?.kind === "demo" ? "演示数据（浏览器内）" : c?.url}</dd>
        <dt>服务端版本</dt>
        <dd className="mono">{s?.version}</dd>
      </dl>
      <div className="row wrap">
        <button className="btn" onClick={disconnect}>
          <LogOut size={14} /> 切换 / 断开
        </button>
        {c?.kind !== "demo" && (
          <button className="btn ghost" onClick={rotate}>
            <RefreshCw size={14} /> 重新生成连接密钥
          </button>
        )}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const guide = useOutletContext<GuideControls>();
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash, key]);
  return (
    <div style={{ maxWidth: 940 }}>
      <div className="page-head">
        <div>
          <div className="eyebrow">配置</div>
          <h1>设置</h1>
        </div>
        <button className="btn" onClick={guide.open}><Compass size={15}/>使用引导</button>
      </div>
      {clientVersion && <ClientScale/>}
      {isIOS && <Section icon={<Download size={18} />} title="客户端更新" desc={`Pilothouse ${clientVersion} · iOS 测试版`}>
        <p className="muted">请在 TestFlight 中查看和安装新版本。</p>
      </Section>}
      {clientVersion && !isIOS && <Section icon={<Download size={18} />} title="客户端更新" desc={`Pilothouse ${clientVersion} · 启动后自动检查新版本`}>
        <button className="btn" onClick={() => window.dispatchEvent(new Event("ph.checkUpdate"))}>
          <RefreshCw size={14} /> 检查更新
        </button>
      </Section>}
      <Section icon={<Download size={18} />} title="服务端升级" desc="打开设置时自动检查新版本">
        <ServerUpdate />
      </Section>
      <Section id="widgets" icon={<Pencil size={18}/>} title="看板组件" desc="绑定采集指标，自定义首页和项目的图表、布局与展示代码">
        <BoardStudio />
      </Section>
      <Section id="model" icon={<Cpu size={18} />} title="模型">
        <ModelSection />
      </Section>
      <Section icon={<Bot size={18} />} title="Agent 引擎" desc="服务端使用 oh-my-pi 作为编程与运维执行工具">
        <EngineSection />
      </Section>
      <GlobalMemorySection key={activeConnection()?.id}/>
      <Section id="channels" icon={<BellRing size={18} />} title="通知渠道" desc="告警、任务失败、授权请求的推送目标">
        <ChannelsSection />
      </Section>
      <Section icon={<RefreshCw size={18} />} title="通用">
        <GeneralSection />
      </Section>
      <Section icon={<Link2 size={18} />} title="连接">
        <ConnectionSection />
      </Section>
    </div>
  );
}
