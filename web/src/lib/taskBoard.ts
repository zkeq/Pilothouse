import type { Task } from "./types";

export const taskStates = ["running", "queued", "success", "failed", "cancelled"] as const;
export type TaskFilter = "all" | Task["status"];
export type TaskSort = "active" | "recent" | "duration";

export function elapsed(task: Task, now: number) {
  if (!task.startedAt || task.status === "queued") return null;
  const start = Date.parse(task.startedAt);
  const end = task.status === "running" ? now : Date.parse(task.finishedAt || "");
  // When only a terminal report arrives, the server uses finishedAt for both timestamps.
  if (!Number.isFinite(end - start) || end < start || (end === start && task.status !== "running")) return null;
  return end - start;
}

export function durationText(ms: number | null) {
  if (ms == null) return "—";
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (hours ? pad(hours) + ":" : "") + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

export function taskProgress(task: Task) {
  if (task.status === "success") return 100;
  return Number.isFinite(task.progress) ? Math.min(100, Math.max(0, task.progress)) : null;
}

export function boardTasks(tasks: Task[], now: number, days: number, group: string, search: string, sort: TaskSort) {
  const query = search.trim().toLowerCase();
  const counts = { all: 0, running: 0, queued: 0, success: 0, failed: 0, cancelled: 0 };
  const rows = tasks.filter(t => {
    if (days && Date.parse(t.updatedAt) < now - days * 86400000) return false;
    if (group && t.group !== group) return false;
    if (query && ![t.name, t.externalId, t.group, t.message, t.id].some(s => s?.toLowerCase().includes(query))) return false;
    counts.all++;
    if (taskStates.includes(t.status)) counts[t.status]++;
    return true;
  });
  const position = (t: Task) => t.status === "running" ? 0 : t.status === "queued" ? 1 : 2;
  rows.sort((a, b) => {
    const order = sort === "active" ? position(a) - position(b)
      : sort === "duration" ? (elapsed(b, now) ?? -1) - (elapsed(a, now) ?? -1) : 0;
    return order || Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
  return { rows, counts };
}
