import { ServerUpdate } from "../components/ServerUpdate";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, BellRing, Cpu, Download, Loader2, LogOut, Plus, RefreshCw, Send, Trash2, Check, Search, Link2 } from "lucide-react";
import { useAgentStatus, useChannels, useSettings, useInvalidate } from "../lib/queries";
import { del, patch, post } from "../lib/api";
import { activeConnection, addConnection, setActive } from "../lib/conn";
import { relTime, cx } from "../lib/format";
import { Field, Modal, Skel, Toggle, toast } from "../components/ui";

const PRESETS = [
  { name: "DeepSeek", url: "https://api.deepseek.com/v1" },
  { name: "硅基流动", url: "https://api.siliconflow.cn/v1" },
  { name: "阿里百炼", url: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { name: "Moonshot", url: "https://api.moonshot.cn/v1" },
  { name: "智谱", url: "https://open.bigmodel.cn/api/paas/v4" },
  { name: "火山方舟", url: "https://ark.cn-beijing.volces.com/api/v3" },
  { name: "OpenRouter", url: "https://openrouter.ai/api/v1" },
];

function Section({ icon, title, desc, children }: { icon: ReactNode; title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="panel" style={{ marginBottom: 16 }}>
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
      </div>
    </section>
  );
}

function ModelSection() {
  const { data: s } = useSettings();
  const inv = useInvalidate();
  const [base, setBase] = useState("");
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [thinking, setThinking] = useState("medium");
  const [q, setQ] = useState("");
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!s) return;
    setBase(s.modelBaseUrl);
    setModels(s.models ?? []);
    setModel(s.model);
    setThinking(s.thinkingLevel || "medium");
  }, [s]);

  const discover = async () => {
    setErr("");
    setFetching(true);
    try {
      const r = await post<{ models: string[]; baseUrl: string }>("/api/settings/models/discover", { baseUrl: base, apiKey: key });
      setModels(r.models);
      if (r.baseUrl) setBase(r.baseUrl);
      if (!r.models.includes(model)) setModel(r.models[0] ?? "");
      toast(`获取到 ${r.models.length} 个模型`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFetching(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await patch("/api/settings", { modelBaseUrl: base, ...(key ? { modelApiKey: key } : {}), model, models, thinkingLevel: thinking });
      setKey("");
      inv("settings", "agent-status");
      toast("模型配置已保存，Agent 会在下一条消息时使用新模型");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => models.filter((m) => m.toLowerCase().includes(q.toLowerCase())), [models, q]);
  if (!s) return <Skel h={200} />;

  return (
    <div className="stack">
      <div className="row wrap" style={{ gap: 6 }}>
        {PRESETS.map((p) => (
          <button key={p.name} className={cx("chip")} style={{ cursor: "pointer", borderColor: base === p.url ? "var(--accent)" : undefined }} onClick={() => setBase(p.url)}>
            {p.name}
          </button>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)", gap: 12 }}>
        <Field label="Base URL" hint="任意 OpenAI 兼容接口，通常以 /v1 结尾">
          <input className="input mono" value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://api.deepseek.com/v1" />
        </Field>
        <Field label="API Key" hint={s.hasApiKey ? "已保存。留空表示不修改" : "只保存在你的服务端"}>
          <input className="input mono" type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={s.hasApiKey ? "••••••••（已保存）" : "sk-…"} />
        </Field>
      </div>
      <div className="row">
        <button className="btn" onClick={discover} disabled={!base || fetching || (!key && !s.hasApiKey)}>
          {fetching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} 获取可用模型
        </button>
        {models.length > 0 && <span className="muted" style={{ fontSize: 12.5 }}>共 {models.length} 个</span>}
      </div>
      {err && <div className="notice error">{err}</div>}
      {models.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          {models.length > 8 && (
            <div className="row" style={{ position: "relative" }}>
              <Search size={14} style={{ position: "absolute", left: 11, color: "var(--muted)" }} />
              <input className="input" style={{ paddingLeft: 32 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索模型" />
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 6, maxHeight: 260, overflow: "auto" }}>
            {filtered.map((m) => (
              <button key={m} className={cx("opt radio", model === m && "on")} onClick={() => setModel(m)}>
                <span className="box">{model === m && <Check size={10} strokeWidth={3} />}</span>
                <span className="mono" style={{ fontSize: 12.5, wordBreak: "break-all" }}>
                  {m}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)", gap: 12 }}>
        <Field label="模型 ID" hint="接口不提供模型列表时可以直接填写">
          <input className="input mono" value={model} onChange={(e) => setModel(e.target.value)} placeholder="deepseek-chat" />
        </Field>
        <Field label="思考强度" hint="仅对推理模型生效">
          <select className="select" value={thinking} onChange={(e) => setThinking(e.target.value)}>
            <option value="off">关闭</option>
            <option value="low">低</option>
            <option value="medium">中</option>
            <option value="high">高</option>
          </select>
        </Field>
      </div>
      <div>
        <button className="btn primary" onClick={save} disabled={saving || !base || !model}>
          {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />} 保存模型配置
        </button>
      </div>
    </div>
  );
}

function EngineSection() {
  const { data: s } = useSettings();
  const [starting, setStarting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const { data: st, refetch } = useAgentStatus(waiting);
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
  if (!s || !st) return <Skel h={140} />;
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
        <Field label="命令审批" hint="默认在会话中确认命令和写入操作。内置引擎的任意 Shell 命令均按可写操作处理。">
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

function AddChannel({ onClose }: { onClose: () => void }) {
  const inv = useInvalidate();
  const [type, setType] = useState("bark");
  const [name, setName] = useState("");
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [sev, setSev] = useState("warning");
  const save = async () => {
    try {
      const r = await post<{ id: string }>("/api/channels", { type, name: name || CHANNEL_TYPES[type].label, config: cfg, minSeverity: sev });
      inv("channels");
      onClose();
      await post(`/api/channels/${r.id}/test`).then(
        () => toast("已发送测试通知"),
        (e) => toast("测试通知失败：" + e.message, "error"),
      );
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const def = CHANNEL_TYPES[type];
  return (
    <Modal
      title="添加通知渠道"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save}>
            保存并发送测试
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="类型">
          <select className="select" value={type} onChange={(e) => (setType(e.target.value), setCfg({}))}>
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
      </div>
    </Modal>
  );
}

function ChannelsSection() {
  const { data, isLoading } = useChannels();
  const inv = useInvalidate();
  const [adding, setAdding] = useState(false);
  if (isLoading) return <Skel h={80} />;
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
                  {c.lastSentAt && ` · 上次推送 ${relTime(c.lastSentAt)}`}
                </div>
                {c.lastError && <div style={{ color: "var(--down)", fontSize: 12 }}>{c.lastError}</div>}
              </div>
              <button
                className="btn sm"
                onClick={() =>
                  post(`/api/channels/${c.id}/test`).then(
                    () => toast("已发送测试通知"),
                    (e) => toast(e.message, "error"),
                  )
                }
              >
                <Send size={12} /> 测试
              </button>
              <Toggle on={c.enabled} onChange={async (v) => (await patch(`/api/channels/${c.id}`, { enabled: v }), inv("channels"))} label="启用" />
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
        <button className="btn" onClick={() => setAdding(true)}>
          <Plus size={14} /> 添加渠道
        </button>
      </div>
      {adding && <AddChannel onClose={() => setAdding(false)} />}
    </div>
  );
}

function GeneralSection() {
  const { data: s } = useSettings();
  const inv = useInvalidate();
  const [v, setV] = useState({ instanceName: "", publicUrl: "", defaultInterval: 300 });
  useEffect(() => {
    if (s) setV({ instanceName: s.instanceName, publicUrl: s.publicUrl, defaultInterval: s.defaultInterval });
  }, [s]);
  if (!s) return <Skel h={100} />;
  return (
    <div className="stack">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <Field label="实例名称">
          <input className="input" value={v.instanceName} onChange={(e) => setV({ ...v, instanceName: e.target.value })} />
        </Field>
        <Field label="对外地址" hint={`用于生成任务上报地址。检测到：${s.detectedUrl}`}>
          <input className="input mono" value={v.publicUrl} onChange={(e) => setV({ ...v, publicUrl: e.target.value })} placeholder={s.detectedUrl} />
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
          onClick={async () => {
            await patch("/api/settings", v).catch((e) => toast(e.message, "error"));
            inv("settings");
            toast("已保存");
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
  return (
    <div style={{ maxWidth: 940 }}>
      <div className="page-head">
        <div>
          <div className="eyebrow">配置</div>
          <h1>设置</h1>
        </div>
      </div>
      <Section icon={<Download size={18} />} title="服务端升级" desc="打开设置时自动检查新版本">
        <ServerUpdate />
      </Section>
      <Section icon={<Cpu size={18} />} title="模型" desc="填写自己的 Base URL 和 Key，自动获取可用模型；推荐国内低延迟模型">
        <ModelSection />
      </Section>
      <Section icon={<Bot size={18} />} title="Agent 引擎" desc="服务端使用 oh-my-pi 作为编程与运维执行工具">
        <EngineSection />
      </Section>
      <Section icon={<BellRing size={18} />} title="通知渠道" desc="告警、任务失败、授权请求的推送目标">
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
