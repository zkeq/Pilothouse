import { useQueryClient } from "@tanstack/react-query";
import type { Overview } from "../lib/types";
import { Skel as Bar } from "./ui";
import "./skeletons.css";

const busy = { role: "status", "aria-busy": true } as const;
const repeat = (count: number) => Array.from({ length: count }, (_, i) => i);

function Heading({ action = 74 }: { action?: number }) {
  return <div className="dash-title"><Bar w="min(36%, 122px)" h={16}/><Bar w={action} h={25}/></div>;
}

function Pair({ size = 14 }: { size?: number }) {
  return <div className="sk-pair"><Bar w="57%" h={size}/><Bar w="83%"/></div>;
}

export function RowsSkeleton({ count = 4 }: { count?: number }) {
  return <div {...busy} aria-label="正在加载列表" className="sk-loading sk-rows">
    {repeat(count).map(i => <div key={i}>
      <Bar w={18} h={18}/><Pair/><Bar w="12%"/>
    </div>)}
  </div>;
}

export function ChartSkeleton({ height, bars = false }: { height?: number; bars?: boolean }) {
  return <div {...busy} aria-label="正在加载图表" className="sk-loading sk-chart" style={{ height }}>
    <div className="sk-axis">{repeat(4).map(i => <Bar key={i} w={24} h={7}/>)}</div>
    <div className="sk-plot">
      {bars ? [32,45,39,62,53,46,59,75,56,38,34,41,33,56,60,72,63,86,78,53,39,65,57,70].map((h,i) =>
        <span key={i} style={{height:h+"%"}}/>) :
        <svg aria-hidden viewBox="0 0 360 90" preserveAspectRatio="none">
          <path d="M0 68 Q15 68 30 57 T60 54 T90 42 T120 34 T150 49 T180 45 T210 26 T240 33 T270 39 T300 23 T330 20 T360 12"
            fill="none" vectorEffect="non-scaling-stroke" stroke="currentColor" strokeWidth="3"/>
        </svg>}
    </div>
    <div className="sk-between">{repeat(4).map(i => <Bar key={i} w="10%" h={7}/>)}</div>
  </div>;
}

export function MapSkeleton() {
  return <div {...busy} aria-label="正在加载架构图" className="sk-loading sk-map">
    <Bar w={112} h={24}/>
    <div>{repeat(3).map(i => <div key={i}><Bar w={19} h={19}/><Pair size={10}/></div>)}</div>
  </div>;
}

function ArchitecturePanel() {
  return <div className="panel architecture"><Heading/><div className="architecture-body"><MapSkeleton/></div></div>;
}

export function LanesSkeleton() {
  return <div {...busy} aria-label="正在加载项目列表" className="sk-loading lanes">
    {repeat(3).map(i => <div key={i} className="lane">
      <div className="lane-id">
        <div className="lane-name"><Bar w={10} h={10}/><Bar w={["51%","66%","40%"][i]} h={17}/></div>
        <Bar w="82%"/><div className="row"><Bar w="34%" h={20}/><Bar w="23%" h={20}/><Bar w="18%" h={20}/></div>
      </div>
      <div className="lane-metrics">{repeat(3).map(j => <div key={j} className="mini">
        <Bar w="55%"/><Bar w="65%" h={22}/><Bar w="40%" h={9}/><Bar h={5}/>
      </div>)}</div>
      <div className="lane-side">
        <div className="row lane-state"><Bar w={52} h={21}/></div>
        <div className="lane-latest muted"><Bar w="80%"/></div><div className="sk-lane-action"><Bar w={44}/></div>
      </div>
    </div>)}
  </div>;
}

export function TrendSkeleton({ bars = true, height }: { bars?: boolean; height?: number }) {
  return <div {...busy} aria-label="正在加载用量趋势" className="sk-loading sk-trend">
    <div className="row">{repeat(3).map(i => <Bar key={i} w="min(21%, 72px)"/>)}</div>
    <div className="sk-between"><Bar w={120} h={22}/><Bar w="24%"/></div>
    <ChartSkeleton bars={bars} height={height ? height + 34 : undefined}/>
    {repeat(3).map(i => <div key={i} className="sk-between sk-ranking">
      <Bar w={["30%", "22%", "26%"][i]}/><Bar w="15%"/>
    </div>)}
  </div>;
}

export function OverviewSkeleton() {
  return <div {...busy} aria-label="正在加载总控台" className="dashboard sk-loading">
    <div className="monitor">
      <section className="panel trend usage-trend">
        <Heading action={220}/>
        <TrendSkeleton/>
      </section>
      <section className="panel health">
        <div className="health-toggle">{repeat(4).map(i => <Bar key={i} w="17%"/>)}</div>
        <Heading/>
        <div className="health-meter">
          <div className="dial-face sk-dial"><Bar w="30%" h={22}/></div>
          <div className="dial-key">{repeat(3).map(i => <Bar key={i} w={80}/>)}</div>
        </div>
        <div className="health-facts">{repeat(4).map(i =>
          <div className="sk-between" key={i}><Bar w="40%"/><Bar w="15%"/></div>)}</div>
        <div className="health-mobile-link"><Bar w={126}/></div>
      </section>
    </div>
    <div className="lane-title"><Bar w={98} h={16}/><Bar w={148} h={29}/></div>
    <LanesSkeleton/>
  </div>;
}

function ProjectBoardSkeleton() {
  return <div className="stack project-board">
    <div className="project-overview">
      <ArchitecturePanel/>
      <section className="panel project-summary">
        <Heading action={50}/>
        <div className="project-facts">{repeat(4).map(i =>
          <div key={i} className="sk-between"><Bar w="min(70%, 80px)"/><Bar w={28} h={15}/></div>)}</div>
        <div className="project-recent"><Bar w="84%"/></div>
      </section>
    </div>
    <div className="project-trends">{repeat(2).map(i => <div key={i} className="panel">
      <Heading/><div className="sk-inset"><Bar w="36%"/><ChartSkeleton/></div>
    </div>)}</div>
  </div>;
}

export function ProjectSkeleton({ id, tab }: { id?: string; tab: string }) {
  const project = useQueryClient().getQueryData<Overview>(["overview"])?.projects.find(p => p.project.id === id)?.project;
  return <div {...busy} aria-label="正在加载项目详情" className="sk-loading">
    <div className="page-head project-head">
      <div className="sk-pair">
        <Bar w={68}/>
        <div className="row project-name">{project ? <h1>{project.name}</h1> : <Bar w={172} h={24}/>}<Bar w={54} h={21}/></div>
        <Bar w="min(100%, 420px)" h={14}/>
      </div>
      <div className="row"><span className="sk-agent"><Bar h={35}/></span><Bar w={35} h={35}/></div>
    </div>
    <div className="project-tabs">
      <div className="tabs sk-tabs">{[50,80,62,64,40,80,45].map((w,i) => <Bar key={i} w={w} h={13}/>)}</div>
      {tab === "board" && <Bar w={83} h={29}/>}
    </div>
    {tab === "board" ? <ProjectBoardSkeleton/> :
      tab === "tasks" ? <div className="task-board"><TaskSkeleton/></div> :
      tab === "agent" ? <div className="panel sk-inset"><ChatSkeleton/></div> :
      <div className="stack">{tab === "resources" && <ArchitecturePanel/>}<div className="panel"><RowsSkeleton count={6}/></div></div>}
  </div>;
}

export function ResourceSkeleton({ compact }: { compact?: boolean }) {
  return <div {...busy} aria-label="正在加载资源详情" className="sk-loading cdn-usage">
    <div className="cdn-head"><Bar w="35%" h={16}/><Bar w="24%" h={25}/></div>
    {!compact && <>
      <div className="cdn-metrics">{repeat(4).map(i => <Pair key={i} size={17}/>)}</div>
      <ChartSkeleton height={194}/>
    </>}
  </div>;
}

export function MonitorSkeleton() {
  return <div {...busy} aria-label="正在加载运行监控" className="sk-loading monitor-detail">
    <div className="sk-between"><Bar w="45%" h={16}/><Bar w="15%"/></div>
    <div className="sk-meters">{repeat(2).map(i => <Pair key={i}/>)}</div>
    <div className="sk-between"><Bar w="35%" h={26}/><Bar w="25%" h={26}/></div>
    <ChartSkeleton/>
    <div><Bar w={82} h={14}/><RowsSkeleton count={3}/></div>
  </div>;
}

export function TaskSkeleton() {
  return <div {...busy} aria-label="正在加载业务任务" className="sk-loading sk-tasks">
    <div className="panel task-summary">{repeat(6).map(i => <Pair key={i} size={23}/>)}</div>
    <div className="sk-between"><Bar w="38%" h={31}/><Bar w="19%" h={31}/></div>
    <div className="task-grid">{repeat(5).map(i => <div key={i} className="panel sk-inset">
      <div className="sk-between"><Bar w="58%" h={15}/><Bar w="23%" h={20}/></div>
      <Pair/><Bar h={6}/><div className="sk-between"><Bar w="26%"/><Bar w="32%"/></div>
    </div>)}</div>
  </div>;
}

export function ServerListSkeleton() {
  return <div {...busy} aria-label="正在加载服务器列表" className="sk-loading server-tiles">
    {repeat(3).map(i => <div key={i} className="panel server-tile">
      <Heading action={54}/>
      <div className="sk-inset"><Bar w="63%"/>{repeat(3).map(j => <Pair key={j} size={9}/>)}<ChartSkeleton height={90}/></div>
    </div>)}
  </div>;
}

export function ServerSkeleton() {
  return <div {...busy} aria-label="正在加载服务器详情" className="sk-loading host-page">
    <div className="host-nav"><Bar w={65}/><Bar w={49}/></div>
    <div className="page-head"><Pair size={24}/></div>
    <div className="host-layout"><ArchitecturePanel/><div className="panel"><Heading/><RowsSkeleton count={3}/></div></div>
    <div className="panel host-health"><Heading/><MonitorSkeleton/></div>
  </div>;
}

export function ChatSkeleton() {
  return <div {...busy} aria-label="正在加载对话" className="sk-loading sk-chat">
    <Bar w="41%" h={42}/><Bar w="84%"/><Bar w="96%"/><Bar w="66%"/>
  </div>;
}

export function WidgetSkeleton({ height = 120 }: { height?: number }) {
  return <div {...busy} aria-label="正在加载组件" className="sk-loading sk-widget" style={{ height }}>
    <Pair size={18}/>{height >= 96 && <Bar h={24}/>}
  </div>;
}

export function FieldsSkeleton() {
  return <div {...busy} aria-label="正在加载设置" className="sk-loading sk-fields">
    {repeat(4).map(i => <div key={i} className="sk-pair"><Bar w="32%"/><Bar h={36}/></div>)}
  </div>;
}
