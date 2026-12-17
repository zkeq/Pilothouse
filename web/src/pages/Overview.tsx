import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Plus, Bot, Siren, ListChecks, Server, Radar, ChevronRight, Pin } from "lucide-react";
import { useOverview, useInvalidate, useSettings } from "../lib/queries";
import { post } from "../lib/api";
import { fmtNum, relTime, statusLabel, cx } from "../lib/format";
import type { OverviewRow } from "../lib/types";
import { Empty, Field, Lamp, Modal, Skel, StatusIcon, toast } from "../components/ui";
import { MiniMetric, WidgetCard } from "../components/Widget";
import { ChainLine } from "../components/Topology";

const rank: Record<string, number> = { down: 0, warn: 1, unknown: 2, ok: 3 };

function Lane({ row, i }: { row: OverviewRow; i: number }) {
  const p = row.project;
  const to = `/projects/${p.id}`;
  const failed = row.tasks24h?.failed ?? 0;
  return (
    <div className={cx("lane", row.status)} style={{ animationDelay: `${Math.min(i, 10) * 45}ms` }}>
      <Link to={to} className="lane-id">
        <div className="lane-name">
          <Lamp status={row.status} lg />
          <span>{p.name}</span>
        </div>
        <ChainLine resources={row.resources} collectors={row.collectors} />
        {p.description && (
          <div className="muted" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {p.description}
          </div>
        )}
      </Link>
      <div className="lane-metrics">
        {row.pinnedData.length ? (
          row.pinnedData.map((w) => <MiniMetric key={w.id} w={w} to={to} />)
        ) : (
          <Link to={to} className="lane-empty">
            <Pin size={13} />
            还没有置顶指标 · 在项目里让 Agent 把关键数字置顶到这里
          </Link>
        )}
      </div>
      <div className="lane-side">
        <div className="row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {row.openAlerts > 0 && (
            <span className="pill down">
              <Siren size={11} /> {row.openAlerts}
            </span>
          )}
          {failed > 0 && <span className="pill down">{failed} 任务失败</span>}
          {row.openAlerts === 0 && failed === 0 && <span className={cx("pill", row.status)}>{statusLabel[row.status]}</span>}
        </div>
        <div className="muted" style={{ fontSize: 11.5, textAlign: "right", maxWidth: 190, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={row.lastActivity?.text}>
          {row.lastActivity ? `${relTime(row.lastActivity.at)} · ${row.lastActivity.text}` : `${row.collectors.length} 个采集器`}
        </div>
        <Link to={to} className="btn sm ghost" aria-label={`进入 ${p.name}`}>
          详情 <ChevronRight size={13} />
        </Link>
      </div>
    </div>
  );
}

function NewProject({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const inv = useInvalidate();
  const nav = useNavigate();
  const create = async () => {
    if (!name.trim()) return;
    try {
      const p = await post<{ id: string }>("/api/projects", { name, description: desc });
      inv("overview");
      onClose();
      nav(`/projects/${p.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <Modal
      title="新建项目"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={create} disabled={!name.trim()}>
            创建
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="项目名">
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 灵犀写作" onKeyDown={(e) => e.key === "Enter" && create()} />
        </Field>
        <Field label="一句话说明（可选）">
          <input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <div className="muted" style={{ fontSize: 12.5 }}>
          创建后进入项目，在项目 Agent 中描述资源分布（前端、后端、服务器、CDN），它会帮你关联资源并配置采集与面板。也可以直接在全局 Agent 里一句话完成。
        </div>
      </div>
    </Modal>
  );
}

export default function Overview() {
  const { data, isLoading, error } = useOverview();
  const { data: settings } = useSettings();
  const [sort, setSort] = useState<"order" | "status">("order");
  const [creating, setCreating] = useState(false);
  const nav = useNavigate();

  const rows = useMemo(() => {
    const list = data?.projects ?? [];
    return sort === "status" ? [...list].sort((a, b) => rank[a.status] - rank[b.status]) : list;
  }, [data, sort]);

  const today = new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" });

  if (error) return <div className="notice error">{(error as Error).message}</div>;

  const k = data?.kpi;
  const ps = k?.projectStatus ?? {};
  const t = k?.tasks24h ?? {};
  const taskDone = (t.success ?? 0) + (t.failed ?? 0);
  const ss = k?.serverStatus ?? {};

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <span className="live-dot" /> 总控台 · {settings?.instanceName || "Pilothouse"} · {today}
          </div>
          <h1>所有项目</h1>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setCreating(true)}>
            <Plus size={15} /> 新建项目
          </button>
          <button className="btn primary" onClick={() => nav("/agent")}>
            <Bot size={15} /> 用 Agent 接入
          </button>
        </div>
      </div>

      {isLoading || !k ? (
        <div className="cluster">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="stack" style={{ gap: 10 }}>
              <Skel h={12} w={80} />
              <Skel h={40} w={120} />
              <Skel h={12} w={140} />
            </div>
          ))}
        </div>
      ) : (
        <div className="cluster" style={{ animation: "rise .4s both" }}>
          <div>
            <div className="kpi-label">
              <Radar size={13} /> 项目在线
            </div>
            <div className="kpi-value">
              {ps.ok ?? 0}
              <small>/ {k.projects}</small>
            </div>
            <div className="kpi-sub">
              {(ps.down ?? 0) > 0 && <span style={{ color: "var(--down)" }}>{ps.down} 异常</span>}
              {(ps.warn ?? 0) > 0 && <span style={{ color: "var(--warn)" }}>{ps.warn} 需注意</span>}
              {(ps.unknown ?? 0) > 0 && <span className="muted">{ps.unknown} 未监控</span>}
              {!ps.down && !ps.warn && k.projects > 0 && <span style={{ color: "var(--ok)" }}>全部正常</span>}
            </div>
            <div className="annunciator" aria-label="各项目状态">
              {data!.projects.map((r) => (
                <Link key={r.project.id} to={`/projects/${r.project.id}`} className={r.status} title={`${r.project.name} · ${statusLabel[r.status]}`} />
              ))}
            </div>
          </div>
          <div>
            <div className="kpi-label">
              <Siren size={13} /> 未处理告警
            </div>
            <div className="kpi-value" style={{ color: k.criticalAlerts ? "var(--down)" : undefined }}>
              {k.openAlerts}
            </div>
            <div className="kpi-sub">
              {k.criticalAlerts > 0 ? <span style={{ color: "var(--down)" }}>{k.criticalAlerts} 个严重</span> : <span className="muted">没有严重告警</span>}
              <Link to="/alerts" className="muted" style={{ textDecoration: "underline", textUnderlineOffset: 2 }}>
                查看
              </Link>
            </div>
          </div>
          <div>
            <div className="kpi-label">
              <ListChecks size={13} /> 业务任务 · 24h
            </div>
            <div className="kpi-value">
              {t.success ?? 0}
              <small>/ {t.total ?? 0}</small>
            </div>
            <div className="kpi-sub">
              {(t.failed ?? 0) > 0 ? <span style={{ color: "var(--down)" }}>{t.failed} 失败</span> : <span className="muted">无失败</span>}
              {(t.running ?? 0) > 0 && <span>{t.running} 运行中</span>}
              {taskDone > 0 && <span className="muted">成功率 {(((t.success ?? 0) / taskDone) * 100).toFixed(0)}%</span>}
            </div>
          </div>
          <div>
            <div className="kpi-label">
              <Server size={13} /> 服务器
            </div>
            <div className="kpi-value">
              {ss.ok ?? 0}
              <small>/ {k.servers}</small>
            </div>
            <div className="kpi-sub">
              {(ss.warn ?? 0) > 0 && <span style={{ color: "var(--warn)" }}>{ss.warn} 需注意</span>}
              {(ss.down ?? 0) > 0 && <span style={{ color: "var(--down)" }}>{ss.down} 失联</span>}
              <span className="muted">{fmtNum(k.collectors.total ?? 0)} 个采集器在跑</span>
            </div>
          </div>
        </div>
      )}

      {data && data.board.length > 0 && (
        <>
          <div className="section-title">全局面板</div>
          <div className="grid">
            {data.board.map((w) => (
              <WidgetCard key={w.id} w={w} />
            ))}
          </div>
        </>
      )}

      <div className="section-title" style={{ justifyContent: "space-between" }}>
        <span>项目 · {data?.projects.length ?? 0}</span>
        <span className="row" style={{ gap: 4, textTransform: "none", letterSpacing: 0 }}>
          <button className={cx("btn sm", sort === "order" ? "" : "ghost")} onClick={() => setSort("order")}>
            默认顺序
          </button>
          <button className={cx("btn sm", sort === "status" ? "" : "ghost")} onClick={() => setSort("status")}>
            异常优先
          </button>
        </span>
      </div>

      {isLoading ? (
        <div className="lanes">
          {[0, 1, 2].map((i) => (
            <Skel key={i} h={96} r={12} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <Empty icon={<Bot size={30} />} title="还没有项目" action={<button className="btn primary" onClick={() => nav("/agent")}><Bot size={15} /> 打开 Agent 开始接入</button>}>
          不用填表单。告诉 Agent 你的项目部署在哪里——“前端在 EdgeOne，后端在 43.154.x.x 的 docker 里”——它会安装所需 CLI、引导授权、找到资源，然后把监控面板搭好。
        </Empty>
      ) : (
        <div className="lanes">
          {rows.map((r, i) => (
            <Lane key={r.project.id} row={r} i={i} />
          ))}
        </div>
      )}

      {data && (data.alerts.length > 0 || data.activity.length > 0) && (
        <div className="split" style={{ marginTop: 28 }}>
          <div className="panel">
            <div className="panel-head">
              <div className="panel-title">最近动态</div>
            </div>
            <div className="panel-body">
              {data.activity.slice(0, 12).map((a) => {
                const pname = data.projects.find((r) => r.project.id === a.projectId)?.project.name;
                return (
                  <div className="feed-item" key={a.id}>
                    <span className="dot" style={{ background: a.kind === "alert" ? "var(--down)" : a.kind === "task" ? "var(--s1)" : "var(--faint)" }} />
                    <div>
                      <div>
                        {pname && <span className="muted">{pname} · </span>}
                        {a.text}
                      </div>
                      <div className="muted mono" style={{ fontSize: 11 }}>
                        {relTime(a.at)}
                      </div>
                    </div>
                  </div>
                );
              })}
              {data.activity.length === 0 && <div className="muted">暂无动态</div>}
            </div>
          </div>
          <div className="panel">
            <div className="panel-head">
              <div className="panel-title">未处理告警</div>
              <Link to="/alerts" className="btn ghost sm">
                全部 <ArrowUpRight size={12} />
              </Link>
            </div>
            <div className="panel-body">
              {data.alerts.length === 0 && <div className="muted" style={{ fontSize: 12.5 }}>一切正常</div>}
              {data.alerts.map((a) => (
                <Link to={a.projectId ? `/projects/${a.projectId}` : "/alerts"} className="task-row" key={a.id}>
                  <StatusIcon status={a.severity === "critical" ? "down" : "warn"} />
                  <div style={{ minWidth: 0 }}>
                    <div>{a.title}</div>
                    <div className="muted" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {a.message}
                    </div>
                  </div>
                  <span className="muted mono" style={{ fontSize: 11 }}>
                    {relTime(a.createdAt)}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
      {creating && <NewProject onClose={() => setCreating(false)} />}
    </div>
  );
}
