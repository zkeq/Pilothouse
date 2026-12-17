import { useEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, ArrowRight, BellRing, Cpu, Globe, Pause, Play, Sparkles } from "lucide-react";
import { Sparkline, TimeChart } from "./charts";
import { Lamp } from "./ui";

const slides = [
  { title: "项目访问趋势", icon: Globe, instruction: "把这三个项目的访问趋势放到首页" },
  { title: "服务器负载", icon: Cpu, instruction: "查看哪台服务器的负载在升高" },
  { title: "异常追踪", icon: BellRing, instruction: "帮我排查刚才的任务失败，给出处理建议" },
];

const end = new Date().setMinutes(0, 0, 0) / 1000;
const examples = ["灵犀写作", "潮汐短链", "Mira 官网"].map((label, i) => ({
  label,
  points: Array.from({ length: 73 }, (_, j) => {
    const x = j / 72;
    const v = 95 + 40 * Math.sin(23*x+i) + 85 * Math.cos(8*x+i)
      + 650 * Math.exp(-((x - .68 + i*.14) ** 2) * 50)
      + 810 * Math.exp(-((x - .94 - i*.07) ** 2) * 185)
      + 66 * Math.abs(Math.cos(54*x + i)) + 50 * Math.sin(128*x + i);
    return { t: end - (72 - j)*1200, v: Math.round(Math.max(18, v * (3 - i*.76))) };
  }),
}));

function Example({ index }: { index: number }) {
  if (index === 0) return <TimeChart series={examples} height={169} unit="次" />;
  if (index === 1) return <div className="sample-list">
    {["hk-api-1", "sh-core-2", "sg-edge-1"].map((server, i) =>
      <div key={server}><Lamp status={i === 1 ? "warn" : "ok"} /><strong>{server}</strong>
        <Sparkline points={examples[i].points.slice(30)} color={i === 1 ? "var(--warn)" : "var(--s3)"} />
        <b>{[32,87,19][i]}%</b>
      </div>)}
  </div>;
  return <div className="sample-list">
    {[
      ["down", "画像刷新失败", "请求超过频率限制", "10:21"],
      ["warn", "Agent 定位原因", "上游接口返回 429", "10:22"],
      ["ok", "重新执行成功", "降低并发后完成 1,284 条更新", "10:25"],
    ].map(([state, title, text, time]) =>
      <div key={title}><Lamp status={state} /><div><strong>{title}</strong><small>{text}</small></div><time>{time}</time></div>)}
  </div>;
}

export function MonitorShowcase() {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [reading, setReading] = useState(false);
  const move = (i: number) => {
    const el = track.current;
    if (el) el.scrollTo({left: ((i + slides.length) % slides.length) * el.clientWidth,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  };
  useEffect(() => {
    if (paused || reading) return;
    const timer = window.setTimeout(() => move(index + 1), 7000);
    return () => window.clearTimeout(timer);
  }, [paused, reading, index]);
  return (
    <section className="showcase" aria-label="监控功能演示" onMouseEnter={() => setReading(true)} onMouseLeave={() => setReading(false)}>
      <div className="sample-track" ref={track} onScroll={e => {
        const el = e.currentTarget;
        setIndex(Math.max(0, Math.min(slides.length - 1, Math.round(el.scrollLeft / el.clientWidth))));
      }} onTouchStart={() => setPaused(true)}>
        {slides.map(({title, icon: Icon, instruction}, i) =>
          <article key={title} className="sample" aria-hidden={index !== i}>
            <header><Icon size={17}/><strong>{title}</strong><span><Activity size={13}/>演示数据</span></header>
            <div className="sample-body"><Example index={i} /></div>
            <footer><Sparkles size={16} /><span>{instruction}</span></footer>
          </article>)}
      </div>
      <div className="sample-control">
        {slides.map(({ title }, i) => <button key={title} aria-label={title} aria-pressed={i === index} onClick={() => move(i)}>{title}</button>)}
        <span className="grow"/>
        <button aria-label="上一项" onClick={() => move(index-1)}><ArrowLeft size={15}/></button>
        <button aria-label={paused ? "自动轮播" : "暂停轮播"} onClick={() => { setPaused(!paused); setReading(false); }}>
          {paused ? <Play size={13}/> : <Pause size={13}/>}
        </button>
        <button aria-label="下一项" onClick={() => move(index+1)}><ArrowRight size={15}/></button>
      </div>
    </section>
  );
}
