import React, { Component, ReactNode, useMemo } from "react";
import { transform } from "sucrase";
import { Sparkline } from "./charts";
import { fmtNum } from "../lib/format";

import { createRoot } from "react-dom/client";

// Standalone frame entry point. Never import this module into the parent app.
const { code, data, theme } = JSON.parse(document.getElementById("payload")!.textContent!);
document.body.style.color = theme.text;
document.documentElement.style.setProperty("--s1", theme.series[0]);

class Boundary extends Component<{ children: ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { err: e.message };
  }
  render() {
    if (this.state.err) return <div className="notice error">组件运行出错：{this.state.err}</div>;
    return this.props.children;
  }
}

function WidgetFrame() {
  const compiled = useMemo(() => {
    try {
      const js = transform(code + "\n;return typeof Widget === 'function' ? Widget : null;", {
        transforms: ["jsx", "typescript"],
        jsxRuntime: "classic",
        production: true,
      }).code;
      // eslint-disable-next-line no-new-func
      const factory = new Function("React", js);
      const Comp = factory(React);
      if (typeof Comp !== "function") return { error: "代码中没有找到 function Widget({ ctx })" };
      return { Comp: Comp as React.ComponentType<{ ctx: any }> };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [code]);

  const ctx = useMemo(
    () => ({
      metric: (name: string) => data?.metrics?.[name],
      series: (name: string) => data?.series?.[name] ?? [],
      data: data?.data,
      tasks: data?.tasks ?? [],
      fmt: (n: number, d?: number) => fmtNum(n, d),
      Sparkline,
      theme,
    }),
    [data],
  );

  if ("error" in compiled) return <div className="notice error">组件编译失败：{compiled.error}</div>;
  const { Comp } = compiled;
  return (
    <Boundary>
      <Comp ctx={ctx} />
    </Boundary>
  );
}

const root = document.getElementById("root")!;
createRoot(root).render(<WidgetFrame />);
const measure = () => {
  if (root.scrollHeight) parent.postMessage({ type: "widget-height", height: root.scrollHeight }, "*");
};
new ResizeObserver(measure).observe(root);
window.addEventListener("load", measure);
