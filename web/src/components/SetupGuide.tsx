import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, BellRing, Boxes, Check, Cloud,
  Code2, Database, GitBranch, Globe, KeyRound, LayoutDashboard, MessageCircle,
  MonitorSmartphone, PlugZap, Radio, Server, ShieldCheck, Smartphone, Sparkles, X,
} from "lucide-react";
import type { Connection } from "../lib/conn";
import type { Overview } from "../lib/types";
import { useChannels, useSettings } from "../lib/queries";
import { clientVersion } from "../lib/native";
import { Logo } from "./ui";
import { ClientDownloads } from "./ClientDownloads";
import "./setup-guide.css";

const steps = [
  { label: "资源授权", title: "在一个面板里管理所有开发资源", icon: PlugZap },
  { label: "业务采集", title: "让项目持续上报数据", icon: Activity },
  { label: "告警通知", title: "让告警找到你", icon: BellRing },
  { label: "下载客户端", title: "把总控台带在身边", icon: MonitorSmartphone },
  { label: "体验 Agent", title: "试着让 Agent 查一次问题", icon: Sparkles },
  { label: "定制看板", title: "把常看的指标放在一起", icon: LayoutDashboard },
];

const sources = [
  { id: "host", name: "服务器与容器", detail: "SSH · Docker", icon: Server, color: "var(--s1)" },
  { id: "cloud", name: "云平台", detail: "腾讯云 · 阿里云", icon: Cloud, color: "var(--s4)" },
  { id: "edge", name: "前端与 CDN", detail: "EdgeOne · Cloudflare", icon: Globe, color: "var(--s3)" },
  { id: "fn", name: "云函数", detail: "SCF · 函数计算 · Workers", icon: Code2, color: "var(--s2)" },
  { id: "data", name: "数据库与存储", detail: "MySQL · Redis · COS · OSS", icon: Database, color: "var(--s6)" },
  { id: "git", name: "代码仓库", detail: "GitHub · CNB · 本地 Git", icon: GitBranch, color: "var(--s5)" },
];

type Progress = { step: number; paused: boolean };
const start: Progress = { step: 0, paused: false };

function readProgress(key: string): Progress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (Number.isInteger(saved?.step) && steps[saved.step]) {
      return { step: saved.step, paused: !!saved.paused };
    }
  } catch { /* A missing or invalid local preference should not block login. */ }
  return null;
}

// Shell is keyed by the connection ID. Never store credentials or chat text here.
export function useSetupGuide(conn: Connection, ready: boolean) {
  const key = "ph.guide." + conn.id;
  const [saved, setSaved] = useState(() => readProgress(key));
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState(() => import.meta.env.DEV && conn.kind === "demo" &&
    new URLSearchParams(location.search).get("guide") === "1");
  useEffect(() => {
    if (!ready || (!preview && (saved || conn.kind === "demo"))) return;
    setPreview(false);
    setSaved(start);
    setVisible(true);
  }, [ready, saved, preview, conn.kind]);

  useEffect(() => {
    if (saved) {
      try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* Keep in-memory progress. */ }
    }
  }, [key, saved]);

  return {
    ...(saved ?? start), visible,
    open: () => setVisible(true),
    update: (changes: Partial<Progress>) => setSaved(s => ({ ...(s ?? start), ...changes })),
    close: (mode: "later" | "pause" | "finish") => {
      setSaved(s => mode === "finish" ? start : { ...(s ?? start), paused: mode === "pause" });
      setVisible(false);
    },
  };
}
export type GuideControls = ReturnType<typeof useSetupGuide>;

function ResourceMap() {
  return <div className="guide-map" aria-hidden="true">
    <svg viewBox="0 0 460 100" fill="none">
      <g stroke="currentColor" strokeWidth="1.4">
        <path d="M24 49H74Q84 49 91 41L100 32Q107 24 117 24H148Q158 24 165 32L174 41Q181 49 191 49H269Q279 49 286 41L295 32Q302 24 312 24H343Q353 24 360 32L369 41Q376 49 386 49H436"/>
        <path d="M74 49Q84 49 91 57L100 66Q107 74 117 74H148Q158 74 165 66L174 57Q181 49 191 49M269 49Q279 49 286 57L295 66Q302 74 312 74H343Q353 74 360 66L369 57Q376 49 386 49"/>
      </g>
      <g fill="#e89c59">{[76, 187, 273, 384].map(x => <circle key={x} cx={x} cy="49" r="3"/>)}</g>
      {[Cloud, Server, GitBranch, Database].map((Icon, i) =>
        <g key={i} transform={"translate(" + (i < 2 ? 132 : 328) + " " + (i % 2 ? 74 : 24) + ")"}>
          <rect x="-17" y="-17" width="34" height="34" rx="10" fill="var(--panel)" stroke="var(--line-2)"/>
          <Icon x="-9" y="-9" size={18} color="var(--text-2)" />
        </g>)}
    </svg>
    <Logo size={62}/>
  </div>;
}

const questions = [
  "哪些项目现在有异常？按影响范围排序，列出判断依据。",
  "过去 24 小时有没有失败的业务任务？帮我查一下可能的原因。",
  "检查最近一次告警前后的容器状态和发布记录，整理一份排查报告。",
];

function Notifications({ configure }: { configure: () => void }) {
  const { data } = useChannels();
  return <>
    <p>添加一个你平时会看的渠道，选择要接收的项目和告警级别。建议先用自己的手机验证一次。</p>
    <div className="guide-list">
      <div><MessageCircle/><section><b>选择通知方式</b>飞书、钉钉、企业微信、Bark 或 Webhook。短信可通过自定义 JavaScript 对接服务商。</section></div>
      <div><BellRing/><section><b>测试并确认收到</b>保存后点「测试」，在手机上确认收到消息，并检查渠道已启用。短信测试可能收费。</section></div>
    </div>
    <div className="guide-actions">
      <button className="btn" onClick={configure}>配置通知渠道 <ArrowUpRight/></button>
      {data && <small>已启用 {data.filter(c => c.enabled).length} 个渠道</small>}
    </div>
  </>;
}

export function SetupGuide({ guide, overview, onDraft }: {
  guide: GuideControls; overview?: Overview; onDraft: (text: string) => void;
}) {
  const { step, update, close } = guide;
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { data: settings } = useSettings();
  const last = step === steps.length - 1;

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.focus();
    return () => el.close();
  }, []);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [step]);

  function go(path: string) {
    close("pause");
    navigate(path);
  }
  function draft(text: string) {
    close("pause");
    onDraft(text);
  }
  function agentAction(label: string, text: string) {
    return settings?.model
      ? <button className="btn" onClick={() => draft(text)}><Sparkles/>{label}<ArrowUpRight/></button>
      : <button className="btn" onClick={() => go("/settings#model")}><KeyRound/>先配置 Agent 模型<ArrowUpRight/></button>;
  }

  const auth = "请先问我要接入哪个项目，再帮我梳理项目涉及的" + sources.map(s => s.name).join("、") +
    "。说明每项监控需要的权限，引导我逐项授权。服务器凭据用专用表单，云平台优先用官方授权链接。只读验证访问范围，列出还缺的权限。安装工具或改动配置前先问我。";
  const collect = "请先和我确认项目名称、入口域名、部署方式和业务指标，检查已授权的资源及已有采集器。拟一份持续监控方案，标明采样周期和缺失的授权。等我确认后再接入项目、配置采集器并验证首批数据。";

  return <dialog ref={dialog} className="ph-guide" aria-labelledby="guide-title"
    onCancel={e => { e.preventDefault(); close("later"); }}>
    <div className="guide-layout">
      <aside>
        <div className="guide-brand"><Logo size={31}/>Pilothouse</div>
        <div className="guide-meter">
          <div>使用引导 <span className="mono">0{step+1} / 0{steps.length}</span></div>
          <div aria-hidden="true">{steps.map((s, i) => <i key={s.label} data-lit={i <= step}/>)}</div>
        </div>
        <nav aria-label="引导步骤">
          {steps.map(({ label, icon: Icon }, i) =>
            <button key={label} aria-current={i === step ? "step" : undefined} onClick={() => update({step:i})}>
              <Icon size={17}/><span>{label}</span>
            </button>)}
        </nav>
        <small>稍后可在「设置」中<br/>重新打开使用引导</small>
      </aside>
      <div className="guide-page">
        <button className="btn ghost icon guide-x" aria-label="关闭引导" onClick={() => close("later")}><X size={18}/></button>
        <div className="guide-scroll" ref={body}>
          <div key={step} className="guide-content">
            {step === 0 && <ResourceMap/>}
            <h2 id="guide-title" aria-live="polite">{steps[step].title}</h2>
            {step === 0 && <>
              <p>部署 Pilothouse 的服务器就是你的<strong>控制节点</strong>。你可以通过内置 Agent 逐项授权，也可以接入 Codex 等外置 Agent 完成授权，让控制节点访问项目所需的资源。</p>
              <ul className="guide-sources" aria-label="可接入的开发资源">
                {sources.map(({id, name, detail, icon: Icon, color}) => (
                  <li key={id}>
                    <Icon size={19} style={{color}}/>
                    <span><b>{name}</b><small>{detail}</small></span>
                  </li>
                ))}
              </ul>
              <div className="guide-actions">
                {settings?.model
                  ? <button className="btn" onClick={() => draft(auth)}><Sparkles/>使用内置 Agent<ArrowUpRight/></button>
                  : <button className="btn" onClick={() => go("/settings#model")}><Sparkles/>配置内置 Agent<ArrowUpRight/></button>}
                <button className="btn" onClick={() => go("/external-agent")}><PlugZap/>接入外置 Agent<ArrowUpRight/></button>
              </div>
              <small className="guide-note"><ShieldCheck/>Pilothouse 将你提供的访问密钥和 SSH 凭据保存在这台控制节点上。</small>
            </>}
            {step === 1 && <>
              <p>告诉 Agent 项目名称、入口域名和部署位置。为每项需要持续跟踪的业务配置采集器，再到「项目 → 采集器」核对首次结果。</p>
              <div className="guide-list">
                <div><Globe/><section><b>前端与 API</b>例如前端托管在 EdgeOne，API 经过多吉云。分别采集流量和请求数，用 HTTP 探测入口。</section></div>
                <div><Boxes/><section><b>后端与容器</b>关联服务器和 Docker 容器，记录内存、CPU 和运行状态。</section></div>
                <div><Radio/><section><b>业务任务</b>定时采集订单量等指标，或让业务主动上报任务进度和失败原因。</section></div>
              </div>
              <div className="guide-actions">
                {agentAction("让 Agent 配置采集", collect)}
                <button className="btn" onClick={() => go("/projects")}>管理项目 <ArrowUpRight/></button>
              </div>
              {overview && <small className="guide-note">当前有 {overview.projects.length} 个项目，{overview.kpi.collectors?.total ?? 0} 个采集器</small>}
            </>}
            {step === 2 && <Notifications configure={() => go("/settings#channels")}/>}
            {step === 3 && <>
              <p>{clientVersion ? "你已经在使用客户端。其他设备也可以连接同一个服务端。" : "网页端可以独立使用。安装客户端后，出门在外也能查看告警、核对指标，随时让 Agent 排查问题。"}</p>
              {!clientVersion && <ClientDownloads showTitle={false}/>}
              <div className="guide-list">
                <div><KeyRound/><section><b>在服务端运行 <code>pilothouse info</code></b>复制以 ph1: 开头的连接码。它包含访问密钥，请只在自己的设备上使用。</section></div>
                <div><Smartphone/><section><b>在客户端选择「连接码」</b>粘贴并连接即可看到已有项目，无需重新授权。外网访问建议使用 HTTPS。</section></div>
              </div>
            </>}
            {step === 4 && <>
              <p>从一次只读排查开始。选择下面的问题，查看并编辑草稿，确认后再发送给内置 Agent。</p>
              <div className="guide-questions">
                {questions.map(q => <button key={q} onClick={() => draft(q + " 只读检查，区分事实与推测，不要修改任何配置。")}>
                  <Sparkles size={17}/>{q}<ArrowUpRight size={16}/>
                </button>)}
              </div>
              <div className="guide-actions">
                <button className="btn" onClick={() => go("/settings#model")}>配置模型 <ArrowUpRight/></button>
                <small>{settings?.model ? "当前模型 · " + settings.model : "发送前请先在设置中保存模型"}</small>
              </div>
            </>}
            {step === 5 && <>
              <p>从已有的采集指标开始。你可以直接编写组件代码，也可以把布局、图表和统计范围告诉 Agent。</p>
              <div className="guide-list">
                <div><LayoutDashboard/><section><b>定制首页或项目面板</b>在「设置 → 看板组件」选择目标面板，添加图表，或用 React JSX 编写自己的卡片。</section></div>
                <div><Code2/><section><b>组合跨项目看板</b>在「看板」里选择多个项目的组件。分享前检查可见内容，持有链接的人无需登录。</section></div>
              </div>
              <div className="guide-actions">
                <button className="btn" onClick={() => go("/settings#widgets")}>编辑组件 <ArrowUpRight/></button>
                <button className="btn" onClick={() => go("/boards")}>管理看板 <ArrowUpRight/></button>
                {agentAction("请 Agent 设计", "请根据我已有的采集指标设计一张看板，展示近 24 小时流量趋势、容器内存和失败任务。先给布局方案，等我确认后再写组件代码，不要公开分享。")}
              </div>
            </>}
          </div>
        </div>
        <footer>
          <button className="btn ghost" onClick={() => close("later")}>稍后再说</button>
          <span className="grow"/>
          {step > 0 && <button className="btn" onClick={() => update({step:step-1})}><ArrowLeft/>上一步</button>}
          <button className="btn primary" onClick={() => last ? close("finish") : update({step:step+1})}>
            {last ? "结束引导" : "下一步"}{last ? <Check/> : <ArrowRight/>}
          </button>
        </footer>
      </div>
    </div>
  </dialog>;
}
