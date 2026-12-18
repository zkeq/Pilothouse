import { useEffect, useLayoutEffect, useRef, useState } from "react";
import runtime from "virtual:widget-frame";

function palette() {
  const styles = getComputedStyle(document.documentElement);
  const color = (name: string) => styles.getPropertyValue("--" + name).trim();
  return {
    scheme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
    panel: color("panel"), panel3: color("panel-3"), bg: color("bg"), line: color("line"), text2: color("text-2"),
    text: color("text"), muted: color("muted"), accent: color("accent"),
    ok: color("ok"), warn: color("warn"), down: color("down"),
    series: Array.from({ length: 8 }, (_, i) => color("s" + (i + 1))),
  };
}

// Only accept bounded height and preview diagnostics from the opaque frame.
export default function CustomWidget({ code, data, height, title, unit, onResult, page=false }: { page?:boolean; code: string; data: Record<string, unknown>; height?: number; title?:string; unit?:string; onResult?:(error:string)=>void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [measured, setMeasured] = useState(120);
  const [theme, setTheme] = useState(palette);
  // Keep the board component mounted as samples refresh. The frame owns
  // the receiving port, so navigation cannot redirect subsequent updates.
  const [port,setPort]=useState<MessagePort|null>(null);
  useEffect(()=>()=>port?.close(),[port]);
  useEffect(()=>{ if(page)port?.postMessage(data); },[data,page,port]);
  useLayoutEffect(() => {
    const observer = new MutationObserver(() => setTheme(palette()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const resize = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== "null") return;
      if (page && e.data?.type==="board-ready" && e.ports[0]) setPort(e.ports[0]);
      if (e.data?.type === "widget-result" && typeof e.data.error === "string") onResult?.(e.data.error.slice(0,300));
      if (e.data?.type === "widget-height" && Number.isFinite(e.data.height)) setMeasured(e.data.height);
    };
    window.addEventListener("message", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", resize);
    };
  }, [onResult,page]);
  const payload = JSON.stringify({ code, page, data:page?{}:data, theme, title, unit, height }).replaceAll("<", "\\u003c");
  const srcDoc = `<!doctype html><html lang="zh-CN"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'">
    <style>html{color-scheme:${theme.scheme};background:transparent}body{background:transparent}
    *{box-sizing:border-box}.chart-wrap{position:relative;width:100%}.chart-tip{position:absolute;pointer-events:none;transform:translateX(-50%);background:var(--panel);border:1px solid var(--line);border-radius:8px;font-size:12px;padding:8px;max-width:95%;white-space:nowrap}
    .row,.tip-row,.legend{display:flex;gap:8px;align-items:center}.tip-row{justify-content:space-between}
    .legend{flex-wrap:wrap;font-size:12px;margin-bottom:6px;color:var(--text-2)}.legend i,.swatch{display:inline-block;width:9px;height:4px;border-radius:3px;margin-right:5px;vertical-align:middle}
    .muted{color:var(--muted)}.mono{font-family:monospace}.error{color:var(--down)}
    body{margin:0;font:14px system-ui,sans-serif;--font-display:system-ui,sans-serif}#root{display:flow-root;overflow-wrap:anywhere}</style>
    </head><body><div id="root"></div>
    <script type="application/json" id="payload">${payload}</script>
    <script>${runtime.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  return <iframe ref={frame} title={page?"自定义看板":"自定义组件"} sandbox="allow-scripts" referrerPolicy="no-referrer"
    srcDoc={srcDoc} style={{ display: "block", width: "100%", colorScheme:theme.scheme, background:"transparent", border: 0, height: Math.min(page?50000:1200, Math.max(36, measured, Number(height) || 0)) }} />;
}
