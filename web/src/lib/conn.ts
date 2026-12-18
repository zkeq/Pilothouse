export interface Connection {
  id: string;
  name: string;
  url: string;
  token: string;
  kind: "server" | "demo";
  expiresAt?: number;
}

export const PUBLIC_SITE = "https://server.dev-tool.cool";

const KEY = "ph.connections";
const ACTIVE = "ph.active";

export const DEMO_CONNECTION: Connection = { id: "demo", name: "演示数据", url: "demo://", token: "", kind: "demo" };

export function listConnections(): Connection[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Connection[]) : [];
    return Array.isArray(list) ? list.filter(c => !c.expiresAt || c.expiresAt * 1000 > Date.now()) : [];
  } catch {
    return [];
  }
}

function save(list: Connection[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function activeConnection(): Connection | null {
  const id = localStorage.getItem(ACTIVE);
  if (!id) return null;
  if (id === "demo") return DEMO_CONNECTION;
  return listConnections().find((c) => c.id === id) ?? null;
}

export function setActive(id: string | null) {
  if (id) localStorage.setItem(ACTIVE, id);
  else localStorage.removeItem(ACTIVE);
}

export function addConnection(c: Omit<Connection, "id" | "kind">): Connection {
  const list = listConnections();
  const existing = list.find((x) => x.url === c.url);
  const conn: Connection = { id: existing?.id ?? Math.random().toString(36).slice(2, 10), kind: "server", ...c };
  save([...list.filter((x) => x.id !== conn.id), conn]);
  return conn;
}

export function removeConnection(id: string) {
  save(listConnections().filter((c) => c.id !== id));
  if (localStorage.getItem(ACTIVE) === id) setActive(null);
}

// Run once before React mounts, even in StrictMode. Never send the ticket
// to a configured server, a redirect target, or the previously active account.
export async function openLoginLink() {
  if (location.pathname !== "/connect" || !location.hash.startsWith("#login=")) return;
  const ticket = location.hash.slice(7);
  history.replaceState(null, "", "/connect");
  try {
    if (!/^[a-f0-9]{48}$/.test(ticket)) throw new Error();
    const res = await fetch("/api/login/exchange", {
      method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ticket}),
    });
    if (!res.ok) throw new Error();
    const {token, name, expiresAt} = await res.json();
    if (typeof token !== "string" || !token.startsWith("ph_web_") || !Number.isSafeInteger(expiresAt)) throw new Error();
    const saved = addConnection({url: location.origin, name: name || location.hostname, token, expiresAt});
    setActive(saved.id);
    history.replaceState(null, "", "/");
  } catch {
    history.replaceState(null, "", "/connect?login=failed");
  }
}

export function normalizeUrl(u: string): string {
  let url = u.trim().replace(/\/+$/, "");
  if (url && !/^https?:\/\//i.test(url)) url = "http://" + url;
  return url;
}

/** Decodes the `ph1:` connection code printed by `pilothouse setup` / `pilothouse info`. */
export function parseConnectionCode(code: string): { url: string; token: string; name: string } | null {
  const raw = code.trim();
  if (!raw.startsWith("ph1:")) return null;
  try {
    let b64 = raw.slice(4).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof obj.u !== "string" || !obj.u || typeof obj.t !== "string" || !obj.t.trim()) return null;
    return { url: normalizeUrl(obj.u), token: obj.t.trim(), name: typeof obj.n === "string" ? obj.n : "" };
  } catch {
    return null;
  }
}
