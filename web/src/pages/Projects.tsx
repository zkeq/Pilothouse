import { LanesSkeleton } from "../components/Skeletons";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Siren, Search, Sparkles, ChevronRight, Pin, FolderKanban } from "lucide-react";
import { useOverview, useInvalidate } from "../lib/queries";
import { post } from "../lib/api";
import { relTime, statusLabel, cx } from "../lib/format";
import type { OverviewRow } from "../lib/types";
import { Lamp, Empty, Field, Modal, toast } from "../components/ui";
import { MiniMetric } from "../components/Widget";
import { ChainLine } from "../components/Topology";

const rank: Record<string, number> = { down: 0, warn: 1, unknown: 2, ok: 3 };

export function Lane({ row, i }: { row: OverviewRow; i: number }) {
  const p = row.project;
  const to = `/projects/${p.id}`;
  const failed = row.tasks24h?.failed ?? 0;
  return (
    <div className={cx("lane", row.status)} style={{ animationDelay: `${Math.min(i, 10) * 45}ms` }}>
      <Link to={to} className="lane-id">
        <div className="lane-name">
          <span>{p.name}</span>
          <Lamp status={row.status} lg />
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
          row.pinnedData.map((w,index) => <MiniMetric key={w.id} w={w} to={to} color={["var(--s1)", "var(--s2)", "var(--s3)"][index % 3]} />)
        ) : (
          <Link to={to} className="lane-empty">
            <Pin size={13} />
            还没有置顶指标 · 在项目里让 Agent 把关键数字置顶到这里
          </Link>
        )}
      </div>
      <div className="lane-side">
        <div className="row lane-state">
          {row.openAlerts > 0 && (
            <span className="pill down">
              <Siren size={11} /> {row.openAlerts} 告警
            </span>
          )}
          {failed > 0 && <span className="pill down">{failed} 任务失败</span>}
          {row.openAlerts === 0 && failed === 0 && <span className={cx("pill", row.status)}>{statusLabel[row.status]}</span>}
        </div>
        <div className="muted lane-latest" title={row.lastActivity?.text}>
          {row.lastActivity ? `${relTime(row.lastActivity.at)} · ${row.lastActivity.text}` : `${row.collectors.length} 个采集器`}
        </div>
        <Link to={to} className="btn sm" aria-label={`进入 ${p.name}`}>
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

export function ProjectActions({ compact = false }: { compact?: boolean }) {
  const [creating, setCreating] = useState(false);
  return (
    <div className="row">
      {!compact && <Link className="btn" to="/agent"><Sparkles size={15} />Agent 接入</Link>}
      <button className="btn primary new-project" aria-label="新建项目" onClick={() => setCreating(true)}><Plus size={16} /><span>新建项目</span></button>
      {creating && <NewProject onClose={() => setCreating(false)} />}
    </div>
  );
}

export default function Projects() {
  const { data, isLoading, error } = useOverview();
  const [search, setSearch] = useState("");
  const [issuesFirst, setIssuesFirst] = useState(false);
  const [filter, setFilter] = useState("");
  const rows = (data?.projects ?? []).filter(({project, status}) =>
    (!filter || filter === status) && [project.name, project.description, ...(project.tags ?? [])]
      .join(" ").toLowerCase().includes(search.trim().toLowerCase())
  );
  if (issuesFirst) rows.sort((a, b) => rank[a.status] - rank[b.status]);
  if (error) return <div className="notice error">{error.message}</div>;
  return (
    <>
      <div className="page-head">
        <h1>项目 {data && <span className="project-count">{data.projects.length}</span>}</h1>
        <ProjectActions />
      </div>
      <div className="project-filters">
        <label className="project-search"><Search size={16} />
          <input value={search} placeholder="搜索项目或标签" aria-label="搜索项目或标签" onChange={e => setSearch(e.target.value)} />
        </label>
        <select className="select" aria-label="项目状态" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">全部状态</option>
          {Object.keys(rank).map(s => <option key={s} value={s}>{statusLabel[s]}</option>)}
        </select>
        <button className="btn" aria-pressed={issuesFirst} onClick={() => setIssuesFirst(!issuesFirst)}>异常优先</button>
      </div>
      {isLoading ? <LanesSkeleton/> : rows.length ? (
        <div className="lanes">{rows.map((r,i) => <Lane key={r.project.id} row={r} i={i} />)}</div>
      ) : <Empty icon={<FolderKanban size={26}/>} title={data?.projects.length ? "没有匹配的项目" : "还没有项目"}>
        {data?.projects.length ? "试试其他关键词或项目状态。" : "新建项目，或让 Agent 帮你接入。"}
      </Empty>}
    </>
  );
}
