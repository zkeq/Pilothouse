import React, { Component, ReactNode, useMemo } from "react";
import { transform } from "sucrase";
import { Sparkline } from "./charts";
import { fmtNum } from "../lib/format";

// Renders an agent-authored React component. The source must define
// `function Widget({ ctx })`; it is compiled in the browser with sucrase.

const theme = {
  text: "#ece5d3",
  muted: "#868069",
  accent: "#d98b3a",
  ok: "#8dbb6c",
  warn: "#e3c14b",
  down: "#e5603f",
  series: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};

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

export default function CustomWidget({ code, data, height }: { code: string; data: any; height?: number }) {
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
      <div style={{ minHeight: height }}>
        <Comp ctx={ctx} />
      </div>
    </Boundary>
  );
}
