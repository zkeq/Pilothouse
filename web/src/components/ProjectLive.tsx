import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import type { ProjectDetail } from "../lib/types";

type Pulse = { fresh: number; total: number; lastRun: string };
const interval = 5000;

export function ProjectLive({ id }: { id: string }) {
  const qc = useQueryClient();
  const [pulse, setPulse] = useState<Pulse>();
  const [error, setError] = useState("");
  useEffect(() => {
    const marker = ["live-project", id];
    let timer: number | undefined;
    let pending: AbortController | undefined;
    let retryAt = 0;
    function pause() {
      window.clearInterval(timer);
      pending?.abort();
      pending = undefined;
      qc.removeQueries({ queryKey: marker });
    }
    async function tick() {
      if (document.hidden || pending || Date.now() < retryAt) return;
      const request = new AbortController();
      pending = request;
      const timeout = window.setTimeout(() => request.abort(), 9000);
      try {
        const data = await api<ProjectDetail & { live: Pulse }>("POST", "/api/projects/" + id + "/live", {}, request.signal);
        if (pending !== request || document.hidden) return;
        if (!data?.live || data.summary?.project.id !== id) throw new ApiError("不支持实时采集", 404);
        setPulse(data.live);
        setError("");
        qc.setQueryData(marker, true);
        qc.setQueryData(["project", id], data);
        qc.invalidateQueries({queryKey:["project", id, "traffic"]});
        qc.invalidateQueries({queryKey:["monitor-history"]});
      } catch (e) {
        if (pending !== request) return;
        const unsupported = e instanceof ApiError && e.status === 404;
        setError(unsupported ? "定时采集" : "连接中断");
        qc.removeQueries({ queryKey: marker });
        if (unsupported) retryAt = Date.now() + 30000;
      } finally {
        window.clearTimeout(timeout);
        if (pending === request) pending = undefined;
      }
    }
    function resume() {
      pause();
      if (document.hidden) return;
      retryAt = 0;
      setPulse(undefined);
      setError("");
      void tick();
      timer = window.setInterval(tick, interval);
    }
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pagehide", pause);
    window.addEventListener("pageshow", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("pageshow", resume);
      pause();
    };
  }, [id,qc]);
  const live = !error && pulse && pulse.total > 0 && pulse.fresh === pulse.total;
  const label = error || (!pulse ? "采集中" : !pulse.total ? "无主动采集" : live ? "LIVE" : "采样延迟");
  const at = pulse?.fresh ? new Date(pulse.lastRun).toLocaleTimeString("zh-CN",{hour12:false}) : "";
  return <div className="project-live" data-live={!!live} title={pulse && !error ? "每 5 秒采集一次，近期已更新 "+pulse.fresh+"/"+pulse.total+" 个采集器" : label}>
    <span/>{label}{!error && !!pulse?.total && <time>5s {at}</time>}
  </div>;
}
