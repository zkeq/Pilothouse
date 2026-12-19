import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Gauge, Server, PanelsTopLeft, Bell, Settings, Sparkles, FolderKanban, RefreshCw, ChevronDown, PlugZap, Compass } from "lucide-react";
import { SetupGuide, useSetupGuide } from "./SetupGuide";
import { ThemeSwitch } from "./ThemeSwitch";
import { ProjectActions } from "../pages/Projects";
import { subscribe } from "../lib/api";
import type { Connection } from "../lib/conn";
import { useAlertCount, useOverview, useProject } from "../lib/queries";
import { AgentChat } from "./AgentChat";
import { Lamp, Logo, toast } from "./ui";

/** Listens to the global event stream and refreshes cached queries. */
function useLiveUpdates(setLive: (v: boolean) => void) {
  const qc = useQueryClient();
  useEffect(() => {
    // Batch scheduled samples separately so they cannot delay alert or task changes.
    function batch(delay: number) {
      const pending = new Map<string, string[]>();
      let timer: number | undefined;
      function flush() {
        timer = undefined;
        for (const queryKey of pending.values()) {
          void qc.invalidateQueries({ queryKey }, { cancelRefetch: false });
        }
        pending.clear();
      }
      return {
        queue(key: string, id?: string) {
          const prefix = id ? [key, id] : [key];
          pending.set(JSON.stringify(prefix), prefix);
          timer ??= window.setTimeout(flush, delay);
        },
        cancel() { window.clearTimeout(timer); },
      };
    }
    const samples = batch(5000);
    const events = batch(600);
    const queue = (...keys: string[]) => keys.forEach(k => events.queue(k));
    const off = subscribe(
      "/api/stream",
      (ev) => {
        const pid = ev.data?.projectId;
        switch (ev.type) {
          case "collector":
          case "metrics":
            samples.queue("overview");
            if (document.hidden || !qc.getQueryData(["live-project", pid])) samples.queue("project", pid);
            if (ev.type === "collector") {
              samples.queue("monitor-history", ev.data?.id);
              samples.queue("cpu-history", pid);
              if (ev.data?.serverId && !qc.getQueryData(["live-server", ev.data.serverId])) samples.queue("servers");
            }
            break;
          case "task":
            events.queue("overview");
            events.queue("project", pid);
            events.queue("tasks", pid);
            break;
          case "alert":
            queue("overview", "alerts");
            events.queue("project", pid);
            if (ev.data?.status === "firing" && ev.data?.count === 1) toast("告警：" + ev.data.title, "error");
            break;
          case "activity":
            queue("activity");
            break;
          case "changed":
            if (ev.data?.kind === "external-keys") {
              queue("external-keys");
              break;
            }
            queue("overview", "project", "servers", "channels", "settings", "alerts");
            break;
        }
      },
      setLive,
    );
    return () => { off(); samples.cancel(); events.cancel(); };
  }, [qc, setLive]);
}

export function Shell({ conn }: { conn: Connection }) {
  const [live, setLive] = useState(false);
  const [dock, setDock] = useState<string | null>(null);
  useLiveUpdates(setLive);
  const loc = useLocation();
  const pm = useMatch("/projects/:id/*");
  const projectId = pm?.params.id;
  const { data, isFetching, isSuccess } = useOverview(!projectId && loc.pathname !== "/health");
  const { data: count } = useAlertCount(!!projectId);
  const { data: project, isFetching: fetchingProject } = useProject(projectId);
  const alerts = (projectId ? count : undefined) ?? data?.kpi.openAlerts ?? 0;
  const guide = useSetupGuide(conn, loc.pathname === "/" && isSuccess && !!data);

  useEffect(() => setDock(null), [loc.pathname]);

  const qc = useQueryClient();

  const nav = [
    { to: "/", label: "总控台", icon: Gauge },
    { to: "/projects", label: "项目", icon: FolderKanban },
    { to: "/servers", label: "服务器", icon: Server },
    { to: "/boards", label: "看板", icon: PanelsTopLeft },
    { to: "/alerts", label: "告警", icon: Bell, badge: alerts },
    { to: "/agent", label: "Agent", icon: Sparkles },
    { to: "/external-agent", label: "外置 Agent", icon: PlugZap },
    { to: "/settings", label: "设置", icon: Settings },
  ];
  const home = loc.pathname === "/";
  const demo = conn.kind === "demo";
  const inChat = loc.pathname.endsWith("/agent");
  const links = nav.map(n => (
    <NavLink key={n.to} to={n.to} title={n.label} className="nav-link">
      <n.icon size={21} strokeWidth={1.8} /><span>{n.label}</span>
      {!!n.badge && <span className="badge">{n.badge}</span>}
    </NavLink>
  ));
  if (loc.pathname === "/health") return <main className="workspace-main health-shell"><Outlet /></main>;
  return (
    <div className="shell">
      <nav className="rail" aria-label="主导航">
        <NavLink to="/" className="rail-logo" title="Pilothouse"><Logo size={42} /></NavLink>
        {links.slice(0,-1)}
        <div className="rail-bottom">{links[links.length - 1]}</div>
      </nav>
      <div className="workspace-main">
        <header className="topbar">
          <NavLink to="/" aria-label="Pilothouse" className="mobile-brand"><Logo size={35} /></NavLink>
          <NavLink to="/" className="brand-name">Pilothouse</NavLink>
          <NavLink to="/connect" className="env-link" title={demo ? "演示数据不保存，点击切换连接" : conn?.url}>
            <Lamp status={demo || live ? "ok" : "warn"}/>
            <strong className="mobile-title">Pilothouse</strong>
            <span>{demo ? "演示模式" : live ? conn?.name || "已连接" : "正在重连"}</span>
            <ChevronDown size={13}/>
          </NavLink>
          <div className="grow" />
          {guide.paused && <button className="btn guide-resume" onClick={guide.open} aria-label="继续引导" title="继续引导">
            <Compass size={17}/><span>继续引导</span>
          </button>}
          <button className="btn icon hide-sm" aria-label="刷新数据" title="刷新数据" onClick={() => qc.invalidateQueries()}>
            <RefreshCw size={16} className={(projectId ? fetchingProject : isFetching) ? "spin" : ""} />
          </button>
          <ThemeSwitch />
          <NavLink to="/settings" aria-label="设置" className="btn icon mobile-settings"><Settings size={18} /></NavLink>
          {!inChat && <button className="btn agent-open" onClick={() => setDock("")} aria-label={project ? "快速提问" : "打开 Agent"}><Sparkles size={15} />{project ? "快速提问" : "Agent"}</button>}
          {home && <ProjectActions compact />}
        </header>
        <main className="main"><Outlet context={guide} /></main>
      </div>
      <nav className="tabbar" aria-label="主导航">{links.slice(0,-1)}</nav>
      {guide.visible && <SetupGuide guide={guide} overview={data} onDraft={setDock} />}
      {dock !== null && <>
        <div className="overlay" style={{ zIndex: 65 }} onClick={() => setDock(null)} />
        <aside className="drawer" aria-label="Agent">
          <AgentChat key={dock || projectId || "global"} projectId={dock ? "" : projectId} projectName={dock ? undefined : project?.summary.project.name}
            initialDraft={dock} onClose={() => setDock(null)} />
        </aside>
      </>}
    </div>
  );
}
