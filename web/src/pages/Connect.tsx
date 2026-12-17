import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Copy, Loader2, Plug, Trash2, PlayCircle, Terminal, ShieldCheck } from "lucide-react";
import { probe } from "../lib/api";
import { addConnection, DEMO_CONNECTION, listConnections, normalizeUrl, parseConnectionCode, removeConnection, setActive } from "../lib/conn";
import { Field, Logo, toast } from "../components/ui";
import { cx } from "../lib/format";

const SITE = typeof location !== "undefined" && location.protocol === "https:" && !location.hostname.includes("localhost") ? location.origin : "https://server-management-cli.netlify.app";

function Dial() {
  const ticks = Array.from({ length: 72 }, (_, i) => i);
  return (
    <svg className="dial" viewBox="0 0 520 520" aria-hidden>
      <g className="dial-rot">
        {ticks.map((i) => {
          const a = (i / 72) * Math.PI * 2;
          const long = i % 6 === 0;
          const r1 = long ? 214 : 226;
          return <line key={i} x1={260 + Math.cos(a) * r1} y1={260 + Math.sin(a) * r1} x2={260 + Math.cos(a) * 240} y2={260 + Math.sin(a) * 240} stroke={long ? "#d98b3a" : "#3b372b"} strokeWidth={long ? 3 : 1.5} />;
        })}
      </g>
      <circle cx="260" cy="260" r="180" fill="none" stroke="#2d2a21" strokeWidth="1" />
      <circle cx="260" cy="260" r="120" fill="none" stroke="#2d2a21" strokeWidth="1" strokeDasharray="3 6" />
      <path d="M260 260 L260 92" stroke="#d98b3a" strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

function CopyLine({ cmd }: { cmd: string }) {
  return (
    <div className="code-block row" style={{ justifyContent: "space-between", gap: 8, padding: "8px 8px 8px 12px" }}>
      <span style={{ overflowX: "auto", whiteSpace: "nowrap" }}>{cmd}</span>
      <button className="btn ghost sm icon" onClick={() => (navigator.clipboard?.writeText(cmd), toast("已复制命令"))} aria-label="复制">
        <Copy size={13} />
      </button>
    </div>
  );
}

export default function Connect() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(listConnections());
  const [mode, setMode] = useState<"code" | "manual">("code");

  // served by the Pilothouse binary itself? prefill the same origin
  useEffect(() => {
    if (location.protocol === "file:" || location.hostname.endsWith("netlify.app")) return;
    fetch("/api/ping")
      .then((r) => r.json())
      .then((d) => {
        if (d?.app === "pilothouse") {
          setUrl(location.origin);
          setName(d.name ?? "");
          setMode("manual");
        }
      })
      .catch(() => {});
  }, []);

  const go = (id: string) => {
    setActive(id);
    qc.clear();
    window.dispatchEvent(new Event("ph-connection"));
    nav("/", { replace: true });
  };

  const connect = async () => {
    setErr("");
    let u = normalizeUrl(url);
    let t = token.trim();
    let n = name.trim();
    if (mode === "code") {
      const parsed = parseConnectionCode(code);
      if (!parsed) {
        setErr("连接码格式不对：应以 ph1: 开头，可在服务器上执行 pilothouse info 查看");
        return;
      }
      u = parsed.url;
      t = parsed.token;
      n = n || parsed.name;
    }
    if (!u || !t) {
      setErr("请填写服务器地址和密钥");
      return;
    }
    setBusy(true);
    try {
      const info = await probe(u, t);
      const c = addConnection({ name: n || info.name || new URL(u).hostname, url: u, token: t });
      toast("已连接 " + c.name);
      go(c.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="connect-wrap">
      <section className="connect-hero">
        <Dial />
        <div style={{ position: "relative" }}>
          <div className="row" style={{ gap: 12 }}>
            <Logo size={44} />
            <div>
              <div className="display" style={{ fontWeight: 600, fontSize: 18 }}>
                Pilothouse
              </div>
              <div className="muted mono" style={{ fontSize: 11, letterSpacing: ".12em" }}>
                AI OPS COCKPIT · SELF-HOSTED
              </div>
            </div>
          </div>
          <h1>
            几十个项目，
            <br />
            一个<em>驾驶舱</em>。
          </h1>
          <p className="text2" style={{ maxWidth: 520, fontSize: 15, lineHeight: 1.7 }}>
            前端在 EdgeOne，后端在服务器的容器里，前面还挂着 CDN——把它们关联成一个项目。和 Agent 说一句话，它会安装 CLI、发来授权链接、连上服务器找出容器，然后持续采集、出问题第一时间推送到你手机。
          </p>
        </div>
        <div className="stack" style={{ position: "relative", gap: 16, marginTop: 36, maxWidth: 560 }}>
          <div className="step">
            <b>1</b>
            <div className="stack" style={{ gap: 8 }}>
              <div>
                在你的服务器上执行一行命令 <span className="muted">（安装服务端与 oh-my-pi Agent，注册为系统服务）</span>
              </div>
              <CopyLine cmd={`curl -fsSL ${SITE}/install.sh | sudo bash -s -- --sslip --mirror`} />
              <div className="muted" style={{ fontSize: 12 }}>
                <ShieldCheck size={12} style={{ verticalAlign: "-2px" }} /> <span className="mono">--sslip</span> 用公网 IP 自动申请 HTTPS 证书（需放行 80/443）；有域名用 <span className="mono">--domain ops.example.com</span>；
                <span className="mono">--mirror</span> 使用国内镜像。
              </div>
            </div>
          </div>
          <div className="step">
            <b>2</b>
            <div>
              复制输出末尾的 <span className="mono" style={{ color: "var(--accent-2)" }}>ph1:</span> 连接码，忘了可以执行 <span className="mono">pilothouse info</span>
            </div>
          </div>
          <div className="step">
            <b>3</b>
            <div>粘贴到右边。网页端、手机客户端都连同一个服务端，项目、授权和监控数据共用。</div>
          </div>
        </div>
      </section>

      <section style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="connect-form">
          <div>
            <div className="eyebrow">
              <Plug size={12} /> 连接服务端
            </div>
            <div className="display" style={{ fontSize: 26, fontWeight: 600 }}>
              连接你的 Pilothouse
            </div>
          </div>

          <div className="tabs" style={{ marginBottom: 0 }}>
            <button className={cx("tab", mode === "code" && "active")} onClick={() => setMode("code")}>
              连接码
            </button>
            <button className={cx("tab", mode === "manual" && "active")} onClick={() => setMode("manual")}>
              地址 + 密钥
            </button>
          </div>

          {mode === "code" ? (
            <Field label="连接码" hint="形如 ph1:eyJ1Ijoi… 的一整串">
              <textarea className="textarea mono" style={{ minHeight: 84, fontSize: 12 }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="ph1:…" autoFocus />
            </Field>
          ) : (
            <>
              <Field label="服务器地址" hint="例如 https://43-154-12-7.sslip.io 或 http://203.0.113.24:8848">
                <input className="input mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
              </Field>
              <Field label="连接密钥" hint="以 ph_ 开头，执行 pilothouse info 查看">
                <input className="input mono" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ph_…" />
              </Field>
            </>
          )}
          <Field label="显示名称（可选）">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 香港运维机" />
          </Field>

          {err && <div className="notice error">{err}</div>}

          <button className="btn primary" style={{ height: 42 }} onClick={connect} disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />} 连接
          </button>

          <button className="btn" style={{ height: 40 }} onClick={() => go(DEMO_CONNECTION.id)}>
            <PlayCircle size={16} /> 先看看演示数据
          </button>

          {saved.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="eyebrow" style={{ marginTop: 8 }}>
                已保存的服务端
              </div>
              <div className="panel">
                {saved.map((c) => (
                  <div className="list-item" key={c.id}>
                    <Terminal size={15} color="var(--accent)" />
                    <div className="grow">
                      <div>{c.name}</div>
                      <div className="muted mono" style={{ fontSize: 11.5 }}>
                        {c.url}
                      </div>
                    </div>
                    <button className="btn sm" onClick={() => go(c.id)}>
                      进入
                    </button>
                    <button
                      className="btn ghost sm icon"
                      aria-label="删除"
                      onClick={() => {
                        removeConnection(c.id);
                        setSaved(listConnections());
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
