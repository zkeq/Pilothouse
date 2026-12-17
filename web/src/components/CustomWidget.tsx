import { useEffect, useRef, useState } from "react";
import runtime from "virtual:widget-frame";

function palette() {
  const styles = getComputedStyle(document.documentElement);
  const color = (name: string) => styles.getPropertyValue("--" + name).trim();
  return {
    text: color("text"), muted: color("muted"), accent: color("accent"),
    ok: color("ok"), warn: color("warn"), down: color("down"),
    series: Array.from({ length: 8 }, (_, i) => color("s" + (i + 1))),
  };
}

// Only a bounded numeric height is accepted back from this opaque-origin frame.
export default function CustomWidget({ code, data, height }: { code: string; data: Record<string, unknown>; height?: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [measured, setMeasured] = useState(120);
  const [theme, setTheme] = useState(palette);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(palette()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const resize = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== "null") return;
      if (e.data?.type === "widget-height" && Number.isFinite(e.data.height)) setMeasured(e.data.height);
    };
    window.addEventListener("message", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", resize);
    };
  }, []);
  const { metrics, series, tasks, data: rows } = data;
  const payload = JSON.stringify({ code, data: { metrics, series, tasks, data: rows }, theme }).replaceAll("<", "\\u003c");
  const srcDoc = `<!doctype html><html lang="zh-CN"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'">
    <style>body{margin:0;font:14px system-ui,sans-serif;--font-display:system-ui,sans-serif}#root{display:flow-root;overflow-wrap:anywhere}</style>
    </head><body><div id="root"></div>
    <script type="application/json" id="payload">${payload}</script>
    <script>${runtime.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  return <iframe ref={frame} title="自定义组件" sandbox="allow-scripts" referrerPolicy="no-referrer"
    srcDoc={srcDoc} style={{ display: "block", width: "100%", border: 0, height: Math.min(1200, Math.max(36, measured, Number(height) || 0)) }} />;
}
