// The hosts inject these small APIs before the SPA loads. Browser builds
// have no VITE_CLIENT_VERSION and never call a native bridge.
export type UpdateAction = "check" | "status" | "download" | "cancel" | "install";
export type UpdateState = {
  phase: "checking" | "current" | "available" | "downloading" | "verifying" | "cancelling" | "cancelled" | "ready" | "disabled" | "failed";
  received?: number; total?: number; version?: string; notes?: string;
};

type Host = Window & {
  mygo?: { call<T = void>(method: string, ...args: unknown[]): Promise<T> };
  Capacitor?: { getPlatform?: () => string; Plugins: {
    ClientUpdate: { update(options: {action: UpdateAction}): Promise<UpdateState> };
    SystemBars: { setStyle(options: { style: string }): Promise<void> };
  } };
};

const version: string | undefined = import.meta.env.VITE_CLIENT_VERSION;
const { mygo, Capacitor } = window as Host;
const plugins = Capacitor?.Plugins;
export const isIOS = !!version && Capacitor?.getPlatform?.() === "ios";
export const clientVersion = version && (mygo || isIOS || plugins?.ClientUpdate) ? version : undefined;
export const maxZoom = mygo ? 150 : 120;
const zoomKey = "ph.client.zoom";
let zoom = 100;
export const clientZoom = () => zoom;
export function watchZoom(notify: () => void) {
  window.addEventListener(zoomKey, notify);
  return () => window.removeEventListener(zoomKey, notify);
}
export function setClientZoom(percent: number) {
  if (!clientVersion) return;
  zoom = Math.min(maxZoom, Math.max(80, Math.round((percent || 100) / 10) * 10));
  localStorage.setItem(zoomKey, String(zoom));
  const cssZoom = () => {
    document.documentElement.style.zoom = String(zoom / 100);
    if (isIOS) document.documentElement.style.setProperty("--ios-zoom", String(zoom / 100));
  };
  if (mygo) mygo.call("Client.SetZoom", zoom).catch(cssZoom);
  else cssZoom();
  window.dispatchEvent(new Event(zoomKey));
}

export function clientUpdate(action: UpdateAction) {
  if (isIOS) return Promise.resolve<UpdateState>({phase: "disabled"});
  return mygo ? mygo.call<UpdateState>("Client.Update", action) : plugins!.ClientUpdate.update({action});
}

if (clientVersion) {
  const root = document.documentElement;
  root.dataset.client = mygo ? "desktop" : isIOS ? "ios" : "android";
  setClientZoom(Number(localStorage.getItem(zoomKey)));
  window.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
    if (!["=", "+", "-", "0"].includes(e.key)) return;
    e.preventDefault();
    setClientZoom(e.key === "0" ? 100 : zoom + (e.key === "-" ? -10 : 10));
  }, true);
  if (!localStorage.getItem("ph.theme") && matchMedia("(prefers-color-scheme: dark)").matches) {
    root.dataset.theme = "dark";
  }
  const syncTheme = () => {
    const dark = root.dataset.theme === "dark";
    const pending = mygo ? mygo.call("Client.SetDark", dark)
      : plugins?.SystemBars?.setStyle({ style: dark ? "DARK" : "LIGHT" });
    pending?.catch(() => console.warn("无法同步窗口主题"));
  };
  syncTheme();
  new MutationObserver(syncTheme).observe(root, { attributeFilter: ["data-theme"] });
}
