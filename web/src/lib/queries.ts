import { useLocation } from "react-router-dom";
import { boardRange } from "./boardRange";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { get } from "./api";
import type { AgentStatus, Channel, Overview, ProjectDetail, ServerInfo, Settings, Alert, Task, Activity } from "./types";

export const useOverview = (enabled=true) => useQuery({ queryKey: ["overview"], queryFn: ({signal}) => get<Overview>("/api/overview", signal), refetchInterval: 60_000, enabled });
export const useAlertCount = (enabled: boolean) => useQuery({
  queryKey: ["alerts", "firing", "count"],
  queryFn: async ({signal}) => {
    const result = await get<Alert[] | {count:number}>("/api/alerts?status=firing&count=1", signal);
    return Array.isArray(result) ? result.length : result.count;
  },
  enabled, refetchInterval: 60_000,
});
export function useBoardRange() {
  return boardRange(new URLSearchParams(useLocation().search).get("range"));
}
export function useProject(id?: string) {
  const range = useBoardRange();
  return useQuery({
    queryKey: ["project", id, range],
    queryFn: ({signal}) => get<ProjectDetail>(`/api/projects/${id}?range=${range}`, signal),
    placeholderData: prev => prev?.summary.project.id === id ? prev : undefined,
    enabled: !!id, refetchInterval: 60_000,
  });
}
export const useServers = () => useQuery({ queryKey: ["servers"], queryFn: () => get<ServerInfo[]>("/api/servers"), refetchInterval: 60_000 });
export const useAlerts = (status = "") => useQuery({ queryKey: ["alerts", status], queryFn: () => get<Alert[]>(`/api/alerts?status=${status}`) });
export const useChannels = () => useQuery({ queryKey: ["channels"], queryFn: () => get<Channel[]>("/api/channels") });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => get<Settings>("/api/settings") });
export const useAgentStatus = (poll = false) =>
  useQuery({ queryKey: ["agent-status"], queryFn: () => get<AgentStatus>("/api/agent/status"), refetchInterval: poll ? 2000 : false });
export const useTasks = (project: string) => useQuery({ queryKey: ["tasks", project], queryFn: () => get<Task[]>(`/api/tasks?project=${project}&limit=200`) });
export const useActivity = (project = "") => useQuery({ queryKey: ["activity", project], queryFn: () => get<Activity[]>(`/api/activity?project=${project}&limit=60`) });

export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}
