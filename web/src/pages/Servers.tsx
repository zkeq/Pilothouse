import { MonitorDialog } from "../components/MonitorHistory";
import { ServerUsage } from "../components/Usage";
import { useEffect, useState, type ChangeEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Bot, Radar, Trash2, Loader2, Activity, Container as ContainerIcon, Cpu, MemoryStick, HardDrive, KeyRound } from "lucide-react";
import { useOverview, useServers, useInvalidate } from "../lib/queries";
import { del, patch, post } from "../lib/api";
import { relTime, statusLabel, cx } from "../lib/format";
import type { ServerInfo } from "../lib/types";
import { Empty, Field, Lamp, Modal, Skel, StatusIcon, toast } from "../components/ui";

function AddServer({ onClose }: { onClose: () => void }) {
  const inv = useInvalidate();
  const [v, setV] = useState({ name: "", host: "", port: "22", user: "root", password: "", privateKey: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setErr("");
    if (!v.host) return setErr("请填写 IP / 域名");
    if (!v.password && !v.privateKey) return setErr("请填写密码或私钥");
    setBusy(true);
    try {
      await post("/api/servers", { ...v, port: Number(v.port) || 22 });
      toast("服务器已接入，正在探查");
      inv("servers", "overview");
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof v) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal
      title="添加服务器"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save} disabled={busy}>
            {busy ? <Loader2 size={14} className="spin" /> : null} 测试连接并保存
          </button>
        </>
      }
    >
      <div className="stack">
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10 }}>
          <Field label="IP / 域名">
            <input className="input mono" value={v.host} onChange={set("host")} placeholder="203.0.113.24" autoFocus />
          </Field>
          <Field label="SSH 端口">
            <input className="input mono" value={v.port} onChange={set("port")} />
          </Field>
          <Field label="用户名">
            <input className="input" value={v.user} onChange={set("user")} />
          </Field>
          <Field label="名称">
            <input className="input" value={v.name} onChange={set("name")} placeholder="可选" />
          </Field>
        </div>
        <Field label="密码（或私钥口令）">
          <input className="input" type="password" autoComplete="new-password" value={v.password} onChange={set("password")} />
        </Field>
        <Field label="私钥（可选）">
          <textarea className="textarea mono" style={{ fontSize: 11.5, minHeight: 70 }} value={v.privateKey} onChange={set("privateKey")} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
        </Field>
        {err && <div className="notice error">{err}</div>}
        <div className="muted" style={{ fontSize: 12 }}>
          凭据只保存在你的 Pilothouse 服务端（权限 0600 的数据文件），不会发送给模型。
        </div>
      </div>
    </Modal>
  );
}

function Discover({ s, onClose }: { s: ServerInfo; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    post(`/api/servers/${s.id}/discover`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [s.id]);
  return (
    <Modal title={`探查 ${s.name}`} onClose={onClose} wide>
      {err ? (
        <div className="notice error">{err}</div>
      ) : !data ? (
        <div className="stack">
          <Skel h={16} w="40%" />
          <Skel h={120} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 16 }}>
          <dl className="kv">
            {Object.entries(data.facts ?? {}).map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd className="mono">{String(v)}</dd>
              </div>
            ))}
          </dl>
          <div>
            <div className="eyebrow">Docker 容器 · {data.containers?.length ?? 0}</div>
            {data.containers?.length ? (
              <div className="table-scroll panel">
                <table className="table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>镜像</th>
                      <th>状态</th>
                      <th>端口</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.containers.map((c: any) => (
                      <tr key={c.name}>
                        <td className="mono">{c.name}</td>
                        <td className="muted mono" style={{ fontSize: 11.5 }}>
                          {c.image}
                        </td>
                        <td>
                          <span className="row" style={{ gap: 6 }}>
                            <Lamp status={c.state === "running" ? "ok" : "down"} /> {c.status}
                          </span>
                        </td>
                        <td className="muted mono" style={{ fontSize: 11 }}>
                          {c.ports}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="muted">{data.dockerNote || "没有发现容器"}</div>
            )}
          </div>
          {data.disks?.length > 0 && (
            <div>
              <div className="eyebrow">磁盘</div>
              <div className="code-block">{data.disks.join("\n")}</div>
            </div>
          )}
          <div className="muted" style={{ fontSize: 12.5 }}>
            要把某个容器关联到项目并持续监控，打开 Agent 说“把 {s.name} 上的 xxx 容器加到项目 YYY”。
          </div>
        </div>
      )}
    </Modal>
  );
}

function Monitor({ s, onClose }: { s: ServerInfo; onClose: () => void }) {
  const { data } = useOverview();
  const inv = useInvalidate();
  const [pid, setPid] = useState(s.projectIds[0] ?? data?.projects[0]?.project.id ?? "");
  const [iv, setIv] = useState(300);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await post(`/api/servers/${s.id}/monitor`, { projectId: pid, interval: iv });
      toast("已添加服务器健康采集");
      inv("servers", "project", "overview");
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`监控 ${s.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={go} disabled={!pid || busy}>
            添加
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="归属项目">
          <select className="select" value={pid} onChange={(e) => setPid(e.target.value)}>
            {(data?.projects ?? []).map((r) => (
              <option key={r.project.id} value={r.project.id}>
                {r.project.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="采集周期" hint="采集 CPU、内存、各分区存储、网络与容器数量">
          <select className="select" value={iv} onChange={(e) => setIv(Number(e.target.value))}>
            {[60, 300, 600, 1800, 3600].map((x) => (
              <option key={x} value={x}>
                每 {x < 3600 ? x / 60 + " 分钟" : "1 小时"}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

function ServerCard({ s, projectNames }: { s: ServerInfo; projectNames: Record<string, string> }) {
  const inv = useInvalidate();
  const [target,setTarget]=useState<{id:string;name:string}|null>(null);
  const related=(s.collectors||[]).filter(c=>c.type!=="server");
  const openServer=()=>s.monitor && setTarget({id:s.monitor.id,name:s.name});
  const [disc, setDisc] = useState(false);
  const [mon, setMon] = useState(false);
  const f = s.facts ?? {};
  const isLocal = s.authType === "local";
  return (
    <div className="panel server-tile">
      <div className="panel-head" style={{ paddingBottom: 4 }}>
        <div className="row" style={{ gap: 10, minWidth: 0 }}>
          <Lamp status={s.status} lg />
          <div style={{ minWidth: 0 }}>
            <div className="display" style={{ fontWeight: 600, fontSize: 16, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {s.monitor ? <button className="host-title" onClick={openServer}>{s.name}</button> : s.name}
            </div>
            <div className="muted mono" style={{ fontSize: 11.5 }}>
              {isLocal ? "Pilothouse 所在主机" : `${s.user}@${s.host}:${s.port}`}
            </div>
          </div>
        </div>
        <div className="row">
          <span className={cx("pill", s.status)}>{statusLabel[s.status] ?? s.status}</span>
          {s.monitor && <button className="btn sm" onClick={openServer}>详情</button>}
        </div>
      </div>
      <div className="panel-body stack" style={{ gap: 10, flex: 1 }}>
        {s.monitor && <ServerUsage monitor={s.monitor} projectNames={projectNames}/>}
        <div className="row wrap" style={{ gap: 6 }}>
          {f.os && <span className="chip">{f.os}</span>}
          {f.cpus && (
            <span className="chip">
              <Cpu size={12} /> {f.cpus} 核
            </span>
          )}
          {f.memMb && (
            <span className="chip">
              <MemoryStick size={12} /> {(Number(f.memMb) / 1024).toFixed(1)} GB
            </span>
          )}
          {f.containers && (
            <span className="chip">
              <ContainerIcon size={12} /> {f.containers} 容器
            </span>
          )}
          {!isLocal && (
            <span className="chip">
              <KeyRound size={12} /> {s.authType === "key" ? "私钥" : "密码"}
            </span>
          )}
        </div>
        {s.lastError && <div className="notice error" style={{ fontSize: 12 }}>{s.lastError}</div>}
        {related.length>0 && <details className="server-related">
        <summary>关联采集器 · {related.length}{related.some(c=>c.status==="down" || c.status==="warn") && " · 有异常"}</summary>
        {related.map((c) => (
          <div key={c.id} className="row" style={{ gap: 8, fontSize: 12.5 }}>
            <StatusIcon status={c.status} />
            <span className="grow" style={{ minWidth: 0 }}>
              {c.type==="docker" ? <button className="host-title" onClick={()=>setTarget({id:c.id,name:c.name})}>{c.name}</button> : <span>{c.name}</span>}
              <span className="muted" style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {c.message}
              </span>
            </span>
            {c.type==="docker" && <button className="btn sm ghost" onClick={()=>setTarget({id:c.id,name:c.name})}>详情</button>}
          </div>
        ))}</details>}
        {s.projectIds.length > 0 && (
          <div className="row wrap" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              关联项目
            </span>
            {s.projectIds.map((id) => (
              <Link key={id} to={`/projects/${id}`} className="chip">
                {projectNames[id] ?? id}
              </Link>
            ))}
          </div>
        )}
        <div className="muted" style={{ fontSize: 11.5, marginTop: "auto" }}>
          最后在线 {relTime(s.lastSeen)}
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn sm" onClick={() => setDisc(true)}>
            <Radar size={13} /> 探查
          </button>
          <button className="btn sm" onClick={() => setMon(true)}>
            <Activity size={13} /> 监控到项目
          </button>
          {!isLocal && (
            <>
              <button
                className="btn ghost sm"
                onClick={async () => {
                  await patch(`/api/servers/${s.id}`, { resetHostKey: true }).catch((e) => toast(e.message, "error"));
                  toast("已重置主机密钥，下次连接会重新记录");
                }}
              >
                重置主机密钥
              </button>
              <button
                className="btn ghost sm icon"
                aria-label="删除服务器"
                onClick={async () => {
                  if (!confirm(`删除服务器「${s.name}」？相关采集器会失败。`)) return;
                  await del(`/api/servers/${s.id}`).catch((e) => toast(e.message, "error"));
                  inv("servers", "overview");
                }}
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      </div>
      {target && <MonitorDialog target={target} close={()=>setTarget(null)}/>}
      {disc && <Discover s={s} onClose={() => setDisc(false)} />}
      {mon && <Monitor s={s} onClose={() => setMon(false)} />}
    </div>
  );
}

export default function Servers() {
  const { data, isLoading } = useServers();
  const { data: ov } = useOverview();
  const [adding, setAdding] = useState(false);
  const nav = useNavigate();
  const names = Object.fromEntries((ov?.projects ?? []).map((r) => [r.project.id, r.project.name]));
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <HardDrive size={12} /> 基础设施
          </div>
          <h1>服务器</h1>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setAdding(true)}>
            <Plus size={15} /> 添加服务器
          </button>
          <button className="btn primary" onClick={() => nav("/agent")}>
            <Bot size={15} /> 让 Agent 接入
          </button>
        </div>
      </div>
      {isLoading ? (
        <div className="grid">
          {[0, 1, 2].map((i) => (
            <div key={i} className="w-md">
              <Skel h={220} r={10} />
            </div>
          ))}
        </div>
      ) : !data?.length ? (
        <Empty title="还没有服务器">添加服务器后，Agent 可以 SSH 上去查看容器、日志，配置健康采集。</Empty>
      ) : (
        <div className="server-tiles">
          {data.map((s) => (
            <ServerCard key={s.id} s={s} projectNames={names} />
          ))}
        </div>
      )}
      {adding && <AddServer onClose={() => setAdding(false)} />}
    </div>
  );
}
