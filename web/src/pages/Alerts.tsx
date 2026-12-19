import { RowsSkeleton } from "../components/Skeletons";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Alert } from "../lib/types";
import { Siren } from "lucide-react";
import { useAlerts, useOverview, useInvalidate } from "../lib/queries";
import { post } from "../lib/api";
import { relTime, statusLabel } from "../lib/format";
import { Empty, StatusIcon, StatusPill, Tabs, toast } from "../components/ui";

type F = "open" | "resolved" | "";

const receipt = { accepted: "已受理", skipped: "脚本跳过", filtered: "无匹配渠道", unconfirmed: "未确认受理" };
const localTime = (iso: string) => new Date(iso).toLocaleTimeString("zh-CN", { hour12: false });

function AlertHistory({ alert }: { alert: Alert }) {
  const { failedProbes: probes = [], deliveries = [] } = alert;
  if (!probes.length && !deliveries.length) return null;
  return (
    <details className="muted" style={{ fontSize: 12, marginTop: 4, lineHeight: 1.8, overflowWrap: "anywhere" }}>
      <summary style={{ cursor: "pointer" }}>
        {probes.length > 0 && `首次检测和 ${probes.length - 1} 次重试均失败 · `}
        {deliveries.length ? "通知记录" : "检测记录"}
      </summary>
      {probes.length > 0 && <div>触发轮次　{probes.map(localTime).join(" → ")}</div>}
      {deliveries.map((d, i) => (
        <div key={i}>
          {localTime(d.at)}　{d.phase === "resolved" ? "恢复" : "告警"}通知 · {d.channel && d.channel + " · "}
          <span style={d.status === "unconfirmed" ? { color: "var(--warn)" } : undefined}>{receipt[d.status]}</span>
          {d.messageId && <> · 消息 ID <span className="mono">{d.messageId}</span></>}
        </div>
      ))}
      {deliveries.some(d => d.messageId) && <div>短信送达状态请凭消息 ID 在服务商后台查询。</div>}
    </details>
  );
}

export default function Alerts() {
  const [f, setF] = useState<F>("open");
  const { data, isLoading, error } = useAlerts(f);
  const { data: ov } = useOverview();
  const inv = useInvalidate();
  const names = Object.fromEntries((ov?.projects ?? []).map((r) => [r.project.id, r.project.name]));
  const op = async (id: string, o: string) => {
    await post(`/api/alerts/${id}/${o}`).catch((e) => toast(e.message, "error"));
    inv("alerts", "overview", "project");
  };
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Siren size={12} /> 告警中心
          </div>
          <h1>告警</h1>
        </div>
        <Link to="/settings" className="btn">
          配置推送渠道
        </Link>
      </div>
      <Tabs<F>
        value={f}
        onChange={setF}
        items={[
          { id: "open", label: "未处理" },
          { id: "resolved", label: "已恢复" },
          { id: "", label: "全部" },
        ]}
      />
      {isLoading ? (
        <div className="panel"><RowsSkeleton count={5}/></div>
      ) : error ? <div className="notice error">{error.message}</div> : !data?.length ? (
        <Empty title={f === "open" ? "没有未处理的告警" : "暂无记录"}>采集器连续失败、业务任务失败、指标越过阈值时会产生告警，并推送到你配置的渠道。</Empty>
      ) : (
        <div className="panel">
          {data.map((a) => (
            <div className="list-item" key={a.id} style={{ flexWrap: "wrap" }}>
              <StatusIcon status={a.status === "resolved" ? "ok" : a.severity === "critical" ? "down" : "warn"} size={16} />
              <div className="grow" style={{ minWidth: 220 }}>
                <div>
                  {a.projectId && (
                    <Link to={`/projects/${a.projectId}`} className="muted">
                      {names[a.projectId] ?? a.projectId} ·{" "}
                    </Link>
                  )}
                  {a.title} {a.count > 1 && <span className="muted mono">{a.failedProbes ? `连续 ${a.count} 轮` : `×${a.count}`}</span>}
                </div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {a.message}
                </div>
                <AlertHistory alert={a} />
              </div>
              <StatusPill status={a.status === "resolved" ? "ok" : a.status === "acked" ? "warn" : "down"}>{statusLabel[a.status]}</StatusPill>
              <span className="muted mono" style={{ fontSize: 11, width: 80, textAlign: "right" }}>
                {relTime(a.createdAt)}
              </span>
              {a.status === "firing" && (
                <button className="btn sm" onClick={() => op(a.id, "ack")}>
                  确认
                </button>
              )}
              {a.status !== "resolved" && (
                <button className="btn sm ghost" onClick={() => op(a.id, "resolve")}>
                  关闭
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
