import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Gauge, Server, Siren, Bot, Settings as SettingsIcon, MessageSquareText } from "lucide-react";
import { subscribe } from "../lib/api";
import { activeConnection } from "../lib/conn";
import { useOverview, useProject } from "../lib/queries";
import { AgentChat } from "./AgentChat";
import { Logo, toast } from "./ui";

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
  const { data } = useOverview();
  const loc = useLocation();
  const pm = useMatch("/projects/:id");
  const projectId = pm?.params.id;
  const { data: project } = useProject(projectId);
  const alerts = data?.kpi.openAlerts ?? 0;
  const conn = activeConnection();

  useEffect(() => setDock(false), [loc.pathname]);

  const nav = [
    { to: "/", label: "总控台", icon: Gauge, end: true },
    { to: "/servers", label: "服务器", icon: Server },
    { to: "/alerts", label: "告警", icon: Siren, badge: alerts },
    { to: "/agent", label: "Agent", icon: Bot },
    { to: "/settings", label: "设置", icon: SettingsIcon },
  ];

  return (
    <div className="shell">
      <nav className="rail" aria-label="主导航">
        <NavLink to="/" className="rail-logo" aria-label="Pilothouse">
          <Logo size={40} />
        </NavLink>
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? "active" : "")}>
            <n.icon size={19} strokeWidth={1.8} />
            {n.label}
            {!!n.badge && <span className="badge">{n.badge}</span>}
          </NavLink>
        ))}
        <div className="rail-spacer" />
        <div title={live ? "实时连接正常" : "实时连接已断开，正在重连"} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
          <span className={live ? "live-dot" : "live-dot off"} />
          <span className="muted mono" style={{ fontSize: 9.5, maxWidth: 64, textAlign: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {conn?.kind === "demo" ? "DEMO" : conn?.name || "server"}
          </span>
        </div>
      </nav>
      <main className="main">
        {conn?.kind === "demo" && (
          <div className="notice" style={{ marginBottom: 16, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
            <span>你正在查看演示数据，所有操作都不会被保存。部署好服务端后，在「设置 → 连接」中填入地址和密钥即可连接你自己的环境。</span>
            <NavLink to="/connect" className="btn sm">
              连接服务器
            </NavLink>
          </div>
        )}
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="主导航">
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? "active" : "")}>
            <n.icon size={20} strokeWidth={1.8} />
            {n.label}
            {!!n.badge && <span className="badge">{n.badge}</span>}
          </NavLink>
        ))}
      </nav>
      {loc.pathname !== "/agent" && !loc.pathname.endsWith("/agent") && (
        <button className="dock-btn" onClick={() => setDock(true)} aria-label="打开 Agent">
          <MessageSquareText size={18} />
          {project ? `问 ${project.summary.project.name}` : "Agent"}
        </button>
      )}
      {dock && (
        <>
          <div className="overlay" style={{ background: "rgba(10,9,6,.4)", zIndex: 65 }} onClick={() => setDock(false)} />
          <aside className="drawer" aria-label="Agent">
            <AgentChat key={projectId ?? "global"} projectId={projectId ?? ""} projectName={project?.summary.project.name} onClose={() => setDock(false)} />
          </aside>
        </>
      )}
    </div>
  );
}
