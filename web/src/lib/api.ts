import { activeConnection, Connection } from "./conn";
import { demoRequest, demoSubscribe } from "./demo";

export class ApiError extends Error {
  status: number;
  constructor(msg: string, status: number) {
    super(msg);
    this.status = status;
  }
}

function conn(): Connection {
  const c = activeConnection();
  if (!c) throw new ApiError("未连接服务器", 0);
  return c;
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const c = conn();
  if (c.kind === "demo") return demoRequest(method, path, body) as Promise<T>;
  let res: Response;
  try {
    res = await fetch(c.url + path, {
      method,
      headers: { Authorization: "Bearer " + c.token, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    const mixed = location.protocol === "https:" && c.url.startsWith("http:");
    throw new ApiError(
      mixed
        ? "浏览器阻止了从 HTTPS 页面访问 http:// 服务器。请直接打开服务器地址使用内置网页端，或为服务端启用 HTTPS（pilothouse setup --sslip）。"
        : "无法连接服务器：" + (e as Error).message,
      0,
    );
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new ApiError((data && data.error) || `HTTP ${res.status}`, res.status);
  return data as T;
}

export const get = <T = any>(p: string) => api<T>("GET", p);
export const post = <T = any>(p: string, b?: unknown) => api<T>("POST", p, b ?? {});
export const patch = <T = any>(p: string, b?: unknown) => api<T>("PATCH", p, b ?? {});
export const del = <T = any>(p: string) => api<T>("DELETE", p);

/** Probe a server before saving the connection. */
export async function probe(url: string, token: string): Promise<{ name: string; version: string }> {
  let ping: Response;
  try {
    ping = await fetch(url + "/api/ping");
  } catch (e) {
    const mixed = location.protocol === "https:" && url.startsWith("http:");
    throw new Error(
      mixed
        ? "当前页面是 HTTPS，浏览器不允许连接 http:// 地址。可直接在浏览器打开该地址使用内置网页端，或用 --sslip 为服务端启用 HTTPS。"
        : "连接失败：" + (e as Error).message + "。请检查地址、端口与安全组。",
    );
  }
  const info = await ping.json().catch(() => null);
  if (!info || info.app !== "pilothouse") throw new Error("该地址不是 Pilothouse 服务端");
  const r = await fetch(url + "/api/settings", { headers: { Authorization: "Bearer " + token } });
  if (r.status === 401) throw new Error("密钥不正确");
  if (!r.ok) throw new Error("HTTP " + r.status);
  return { name: info.name, version: info.version };
}

export interface StreamEvent {
  type: string;
  data: any;
}

/** Subscribes to a server-sent event stream; reconnects automatically. Returns an unsubscribe fn. */
export function subscribe(path: string, onEvent: (e: StreamEvent) => void, onState?: (live: boolean) => void): () => void {
  const c = activeConnection();
  if (!c) return () => {};
  if (c.kind === "demo") return demoSubscribe(path, onEvent);
  let stopped = false;
  let ctrl: AbortController | null = null;
  let retry = 1000;

  const run = async () => {
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const res = await fetch(c.url + path, { headers: { Authorization: "Bearer " + c.token }, signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error("stream " + res.status);
        onState?.(true);
        retry = 1000;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const chunk = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const line = chunk.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            try {
              onEvent(JSON.parse(line.slice(6)));
            } catch {
              /* ignore malformed */
            }
          }
        }
      } catch {
        /* reconnect below */
      }
      onState?.(false);
      if (stopped) break;
      await new Promise((r) => setTimeout(r, retry));
      retry = Math.min(retry * 2, 15000);
    }
  };
  run();
  return () => {
    stopped = true;
    ctrl?.abort();
  };
}
