import { MonitorShowcase } from "../components/MonitorShowcase";
import { ThemeSwitch } from "../components/ThemeSwitch";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Copy, Download, Github, GitBranch, Loader2, Plug, Trash2, PlayCircle, Terminal, ShieldCheck } from "lucide-react";
import { ApiError, probe } from "../lib/api";
import { addConnection, DEMO_CONNECTION, listConnections, normalizeUrl, parseConnectionCode, PUBLIC_SITE, removeConnection, setActive } from "../lib/conn";
import { Field, Logo, toast } from "../components/ui";
import { cx } from "../lib/format";
import { isIOS } from "../lib/native";

const downloadsBase = import.meta.env.VITE_CLIENT_DOWNLOAD_BASE || PUBLIC_SITE + "/clients";
const platforms = [
  { id: "windows", name: "Windows", detail: "x64 · EXE", file: "pilothouse-windows-x64.exe" },
  { id: "macos", name: "macOS", detail: "通用版 · DMG", file: "pilothouse-macos-universal.dmg" },
  { id: "android", name: "Android", detail: "安卓 · APK", file: "pilothouse-android.apk" },
  { id: "ios", name: "iOS", detail: "TestFlight", url: "https://testflight.apple.com/join/T81B5MzK" },
];

function CopyLine({ cmd }: { cmd: string }) {
  return (
    <div className="code-block row" style={{ justifyContent: "space-between", gap: 8, padding: "8px 8px 8px 12px" }}>
      <span>{cmd}</span>
      <button className="btn ghost sm icon" onClick={async () => {
        try { await navigator.clipboard.writeText(cmd); toast("已复制命令"); }
        catch { toast("无法访问剪贴板，请长按命令复制", "error"); }
      }} aria-label="复制">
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
  const [err, setErr] = useState(new URLSearchParams(location.search).get("login") === "failed"
    ? "直达链接不可用。请运行 pilothouse info 获取新链接，或使用连接码。" : "");
  const [saved, setSaved] = useState(listConnections());
  const [mode, setMode] = useState<"code" | "manual">("code");

  // served by the Pilothouse binary itself? prefill the same origin
  useEffect(() => {
    if (import.meta.env.VITE_CLIENT_VERSION || location.protocol === "file:" || location.origin === PUBLIC_SITE || location.hostname.endsWith(".netlify.app")) return;
    fetch("/api/ping")
      .then((r) => r.json())
      .then((d) => {
        if (d?.app === "pilothouse") {
          setUrl(location.origin);
        }
      })
      .catch(() => {});
  }, []);

  const parsedCode = mode === "code" ? parseConnectionCode(code) : null;
  const target = mode === "code" ? parsedCode?.url : normalizeUrl(url);
  let directPage = "";
  let serverAddress = "";
  if (target) {
    try {
      const parsed = new URL(target);
      if (!parsed.username && !parsed.password && ["https:", "http:"].includes(parsed.protocol)) {
        serverAddress = parsed.origin;
        if (!import.meta.env.VITE_CLIENT_VERSION && location.protocol === "https:" && parsed.protocol === "http:" &&
          !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) directPage = serverAddress + "/connect";
      }
    } catch { /* The connection check will report invalid URLs. */ }
  }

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
      const parsed = parsedCode;
      if (!parsed) {
        setErr("连接码格式不对：应以 ph1: 开头，可在服务器上执行 pilothouse info 查看");
        return;
      }
      u = parsed.url;
      t = parsed.token;
      n = n || parsed.name;
    }
    if (!serverAddress || !t) {
      setErr("请填写有效的 HTTP 或 HTTPS 地址和密钥");
      return;
    }
    setBusy(true);
    try {
      const info = await probe(u, t);
      const c = addConnection({ name: n || info.name || new URL(u).hostname, url: u, token: t });
      toast("已连接 " + c.name);
      go(c.id);
    } catch (e) {
      if (directPage && e instanceof ApiError && e.status === 0) {
        // Navigate without passing credentials through the URL or a third party.
        window.location.assign(directPage);
        return;
      }
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="connect-wrap"><div className="connect-theme"><ThemeSwitch /></div>
      <section className="connect-hero">
        <div className="connect-intro">
          <div className="connect-brand">
            <div className="connect-logo"><Logo size={38} />Pilothouse</div>
            <nav className="connect-repos" aria-label="项目源码">
              <a href="https://github.com/zkeq/Pilothouse" target="_blank" rel="noopener noreferrer">
                <Github size={16} aria-hidden="true" />GitHub<ArrowUpRight size={13} aria-hidden="true" />
              </a>
              <a href="https://cnb.cool/onmicrosoft/Pilothouse" target="_blank" rel="noopener noreferrer">
                <GitBranch size={16} aria-hidden="true" />CNB<ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </nav>
          </div>
          <h1>项目运行，一目了然。</h1>
          <p>从流量变化到任务告警，滑动查看示例。连接后，直接告诉 Agent 你想看什么。</p>
          <MonitorShowcase />
          {!isIOS && <nav className="client-downloads" aria-label="下载客户端">
            <h2><Download size={16} aria-hidden="true" />下载客户端</h2>
            {platforms.map(({id, name, detail, file, url}) => (
              <a key={id} href={url ?? downloadsBase + "/" + file} download={file ? true : undefined}
                 target={url ? "_blank" : undefined} rel={url ? "noopener noreferrer" : undefined}>
                <svg width="26" height="26" aria-hidden="true"><use href={"/platforms.svg#" + id} /></svg>
                <span>{name}</span><small>{detail}</small>
              </a>
            ))}
          </nav>}
          <div className="setup-guide">
            <h2><Terminal size={16} />在 Linux 服务器安装</h2>
            <CopyLine cmd={"curl -fsSL " + PUBLIC_SITE + "/install.sh | sudo bash -s -- --mirror"} />
            <p>放行所选端口，点击安装完成后的一次性链接即可进入看板。运行 <span className="mono">pilothouse info</span> 可生成新链接或查看连接码。</p>
            <details><summary><ShieldCheck size={14} />随机端口与 HTTPS</summary>
              默认使用 6000–7999 内的可用端口。HTTP 不加密。公网建议配置反向代理或用 --tls-cert 和 --tls-key 指定证书。使用 --sslip 或 --domain 自动签发证书需开放 80 和 443。
            </details>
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
            <Field label="连接码" hint="粘贴以 ph1: 开头的整段连接码，已包含端口和密钥">
              <textarea className="textarea mono" style={{ minHeight: 84, fontSize: 12 }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="ph1:…" />
            </Field>
          ) : (
            <>
              <Field label="服务器地址" hint="例如 https://ops.example.com:7241 或 http://192.168.1.8:7241">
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

          {parsedCode && serverAddress && (
            <div className="connect-target"><Terminal size={15} />连接至 <span className="mono">{serverAddress}</span></div>
          )}
          {directPage && <small className="muted">若浏览器拦截直连，将打开服务端页面，请在那里粘贴{parsedCode ? "连接码" : "密钥"}。</small>}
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
