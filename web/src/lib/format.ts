import type { Status } from "./types";

export function fmtNum(v: number | undefined | null, decimals?: number): string {
  if (v === undefined || v === null || Number.isNaN(v)) return "—";
  const abs = Math.abs(v);
  if (decimals === undefined) {
    if (abs >= 1e8) return (v / 1e8).toFixed(abs >= 1e9 ? 1 : 2).replace(/\.0+$/, "") + "亿";
    if (abs >= 1e5) return (v / 1e4).toFixed(abs >= 1e6 ? 0 : 1).replace(/\.0$/, "") + "万";
    if (abs >= 1000) return Math.round(v).toLocaleString("en-US");
    if (abs >= 100) return v.toFixed(0);
    if (abs >= 10) return v.toFixed(1).replace(/\.0$/, "");
    if (abs === 0) return "0";
    return v.toFixed(2).replace(/0$/, "").replace(/\.0$/, "");
  }
  return v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function usageBucketLabel(minutes: number) {
  return minutes === 60 ? "1 小时" : minutes + " 分钟";
}

export function usageCurveLabel(mode?: string, minutes?: number) {
  if (mode !== "interval") return "累计曲线";
  return minutes ? "分时 · " + usageBucketLabel(minutes) : "分时曲线";
}

export function relTime(iso?: string | number | null): string {
  if (!iso) return "从未";
  const t = typeof iso === "number" ? iso * 1000 : new Date(iso).getTime();
  if (!t || Number.isNaN(t)) return "—";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 0) return "刚刚";
  if (s < 45) return "刚刚";
  if (s < 3600) return Math.round(s / 60) + " 分钟前";
  if (s < 86400) return Math.round(s / 3600) + " 小时前";
  if (s < 86400 * 30) return Math.round(s / 86400) + " 天前";
  return new Date(t).toLocaleDateString("zh-CN");
}

export function clock(ts: number): string {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function dayClock(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${clock(ts)}`;
}

export const statusLabel: Record<string, string> = {
  ok: "正常",
  warn: "注意",
  down: "异常",
  unknown: "未知",
  firing: "告警中",
  acked: "已确认",
  resolved: "已恢复",
  queued: "排队",
  running: "运行中",
  success: "成功",
  failed: "失败",
  cancelled: "取消",
};

export function statusOf(s?: string): Status {
  if (s === "ok" || s === "warn" || s === "down") return s;
  return "unknown";
}

export const providerLabel: Record<string, string> = {
  dogecloud: "多吉云",
  edgeone: "EdgeOne",
  cloudflare: "Cloudflare",
  tencentcloud: "腾讯云",
  aliyun: "阿里云",
  docker: "Docker",
  vercel: "Vercel",
  netlify: "Netlify",
  self: "自建",
  github: "GitHub",
  aws: "AWS",
  huaweicloud: "华为云",
  qiniu: "七牛",
  upyun: "又拍云",
};

export const kindLabel: Record<string, string> = {
  frontend: "前端",
  backend: "后端",
  cdn: "CDN",
  server: "服务器",
  container: "容器",
  database: "数据库",
  domain: "域名",
  queue: "队列",
  storage: "存储",
  other: "其他",
};

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
