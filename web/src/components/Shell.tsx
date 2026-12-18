import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Gauge, Server, Bell, Settings, Sparkles, FolderKanban, RefreshCw, ChevronDown, PlugZap } from "lucide-react";
import { ThemeSwitch } from "./ThemeSwitch";
import { ProjectActions } from "../pages/Projects";
import { subscribe } from "../lib/api";
import { activeConnection } from "../lib/conn";
import { useOverview, useProject } from "../lib/queries";
import { AgentChat } from "./AgentChat";
import { Lamp, Logo, toast } from "./ui";

/** Listens to the global event stream and refreshes cached queries. */
function useLiveUpdates(setLive: (v: boolean) => void) {
  const qc = useQueryClient();
  const timer = useRef<number | null>(null);
  useEffect(() => {
    const pending = new Set<string>();
    const flush = () => {
      timer.current = null;
      pending.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      pending.clear();
    };
    const queue = (...keys: string[]) => {
      keys.forEach((k) => pending.add(k));
      if (timer.current === null) timer.current = window.setTimeout(flush, 600);
    };
    return subscribe(
      "/api/stream",
      (ev) => {
        switch (ev.type) {
          case "collector":
            // A visible live page gets all its own probes in one response.
            if (!document.hidden && (qc.getQueryData(["live-project", ev.data?.projectId]) ||
                (["server", "docker"].includes(ev.data?.type) && qc.getQueryData(["live-server", ev.data?.serverId])))) break;
            queue("monitor-history", "cpu-history");
            queue("overview", "project", "servers");
            break;
          case "metrics":
            queue("overview", "project", "servers");
            break;
          case "task":
            queue("overview", "project", "tasks");
            break;
          case "alert":
            queue("overview", "project", "alerts");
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
  }, [qc, setLive]);
}

export function Shell() {
  const [live, setLive] = useState(false);
  const [dock, setDock] = useState(false);
  useLiveUpdates(setLive);
  const loc = useLocation();
  const { data, isFetching } = useOverview(loc.pathname !== "/health");
  const pm = useMatch("/projects/:id/*");
  const projectId = pm?.params.id;
  const { data: project } = useProject(projectId);
  const alerts = data?.kpi.openAlerts ?? 0;
  const conn = activeConnection();

  useEffect(() => setDock(false), [loc.pathname]);

  const qc = useQueryClient();

  const nav = [
    { to: "/", label: "总控台", icon: Gauge },
    { to: "/projects", label: "项目", icon: FolderKanban },
    { to: "/servers", label: "服务器", icon: Server },
    { to: "/alerts", label: "告警", icon: Bell, badge: alerts },
    { to: "/agent", label: "Agent", icon: Sparkles },
    { to: "/external-agent", label: "外置 Agent", icon: PlugZap },
    { to: "/settings", label: "设置", icon: Settings },
  ];
  const home = loc.pathname === "/";
  const demo = conn?.kind === "demo";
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
          <button className="btn icon hide-sm" aria-label="刷新数据" title="刷新数据" onClick={() => qc.invalidateQueries()}>
            <RefreshCw size={16} className={isFetching ? "spin" : ""} />
          </button>
          <ThemeSwitch />
          <NavLink to="/settings" aria-label="设置" className="btn icon mobile-settings"><Settings size={18} /></NavLink>
          {!inChat && <button className="btn agent-open" onClick={() => setDock(true)} aria-label={project ? "快速提问" : "打开 Agent"}><Sparkles size={15} />{project ? "快速提问" : "Agent"}</button>}
          {home && <ProjectActions compact />}
        </header>
        <main className="main"><Outlet /></main>
      </div>
      <nav className="tabbar" aria-label="主导航">{links.slice(0,-1)}</nav>
      {dock && <>
        <div className="overlay" style={{ zIndex: 65 }} onClick={() => setDock(false)} />
        <aside className="drawer" aria-label="Agent">
          <AgentChat key={projectId ?? "global"} projectId={projectId ?? ""} projectName={project?.summary.project.name} onClose={() => setDock(false)} />
        </aside>
      </>}
    </div>
  );
}
