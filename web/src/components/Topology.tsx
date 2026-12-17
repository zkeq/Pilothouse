import { Fragment } from "react";
import { Box, Cloud, Container, Database, Globe, HardDrive, Layers, Monitor, Server, Workflow } from "lucide-react";
import type { CollectorBrief, Resource } from "../lib/types";
import { kindLabel, providerLabel } from "../lib/format";
import { useProject } from "../lib/queries";
import { Lamp } from "./ui";

export function KindIcon({ kind, size = 13 }: { kind: string; size?: number }) {
  const p = { size, strokeWidth: 1.8 };
  switch (kind) {
    case "frontend":
      return <Monitor {...p} />;
    case "backend":
      return <Workflow {...p} />;
    case "cdn":
      return <Cloud {...p} />;
    case "server":
      return <Server {...p} />;
    case "container":
      return <Container {...p} />;
    case "database":
      return <Database {...p} />;
    case "domain":
      return <Globe {...p} />;
    case "storage":
      return <HardDrive {...p} />;
    case "queue":
      return <Layers {...p} />;
  }
  return <Box {...p} />;
}

/** Orders resources into request chains following `upstream` links. */
export function buildChains(resources: Resource[]): Resource[][] {
  const byId = new Map(resources.map((r) => [r.id, r]));
  const referenced = new Set(resources.map((r) => r.upstream).filter(Boolean) as string[]);
  const used = new Set<string>();
  const chains: Resource[][] = [];
  const order = ["domain", "cdn", "frontend", "backend", "container", "database", "queue", "storage", "server", "other"];
  const heads = resources.filter((r) => !referenced.has(r.id)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  for (const h of heads) {
    if (used.has(h.id)) continue;
    const chain: Resource[] = [];
    let cur: Resource | undefined = h;
    while (cur && !used.has(cur.id)) {
      chain.push(cur);
      used.add(cur.id);
      cur = cur.upstream ? byId.get(cur.upstream) : undefined;
    }
    chains.push(chain);
  }
  for (const r of resources) if (!used.has(r.id)) chains.push([r]);
  // multi-node chains first
  return chains.sort((a, b) => b.length - a.length);
}

function nodeStatus(r: Resource, collectors: CollectorBrief[]) {
  const mine = collectors.filter((c) => c.resourceId === r.id);
  if (!mine.length) return undefined;
  if (mine.some((c) => c.status === "down")) return "down";
  if (mine.some((c) => c.status === "warn")) return "warn";
  if (mine.every((c) => c.status === "ok")) return "ok";
  return "unknown";
}

/** Compact chain used in home lanes. */
export function ChainLine({ resources, collectors, max = 5 }: { resources: Resource[]; collectors: CollectorBrief[]; max?: number }) {
  const chains = buildChains(resources);
  const main = chains[0] ?? [];
  const rest = resources.length - Math.min(max, main.length);
  if (!resources.length) return <span className="muted" style={{ fontSize: 12 }}>未关联资源</span>;
  return (
    <div className="chain">
      {main.slice(0, max).map((r, i) => {
        const st = nodeStatus(r, collectors);
        return (
          <Fragment key={r.id}>
            {i > 0 && <span className="arrow">→</span>}
            <span className="node" title={`${kindLabel[r.kind] ?? r.kind} · ${r.name}`}>
              {st ? <Lamp status={st} /> : <KindIcon kind={r.kind} size={11} />}
              {providerLabel[r.provider] ?? (r.provider || kindLabel[r.kind])}
              {r.kind === "container" ? " · " + (r.container || r.name) : ""}
            </span>
          </Fragment>
        );
      })}
      {rest > 0 && <span className="muted" style={{ marginLeft: 4 }}>+{rest}</span>}
    </div>
  );
}

export function TopologyView({ resources, collectors }: { resources: Resource[]; collectors: CollectorBrief[] }) {
  const chains = buildChains(resources);
  if (!resources.length) return <div className="muted" style={{ fontSize: 12.5 }}>还没有关联资源。在 Agent 中描述你的部署方式，例如“前端在 EdgeOne，后端是 hk-api-1 上的 api 容器”。</div>;
  return (
    <div className="topology-map">
      {chains.map((chain, ci) => (
        <div className={chain.length === 1 ? "topology isolated" : "topology"} key={ci}>
          {chain.map((r, i) => {
            const st = nodeStatus(r, collectors);
            return (
              <Fragment key={r.id}>
                {i > 0 && <div className="topo-link" />}
                <div className="topo-node" title={[r.name,r.endpoint].filter(Boolean).join(" · ")}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <span className="topo-kind row" style={{ gap: 5 }}>
                      <KindIcon kind={r.kind} size={11} />
                      {kindLabel[r.kind] ?? r.kind}
                    </span>
                    {st && <Lamp status={st} />}
                  </div>
                  <div style={{ fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</div>
                  <div className="muted" style={{ fontSize: 11.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {providerLabel[r.provider] ?? r.provider}
                    {r.endpoint ? " · " + r.endpoint.replace(/^https?:\/\//, "") : ""}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function Topology({ projectId }: { projectId: string }) {
  const { data } = useProject(projectId);
  if (!data) return <div className="skel" style={{ height: 70 }} />;
  return <TopologyView resources={data.summary.resources} collectors={data.summary.collectors} />;
}
