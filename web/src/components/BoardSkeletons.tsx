import { Skel } from "./ui";
import "../pages/boards.css";

const busy = { role: "status", "aria-busy": true, "aria-label": "正在加载看板" } as const;

export function BoardContentSkeleton() {
  return <div {...busy} className="sk-loading sk-board-content">
    <div className="board-numbers">
      {[42,58,46,52].map(width => <section key={width} className="panel board-box">
        <Skel w={width+"%"}/><Skel w="65%" h={24}/><Skel h={30}/>
      </section>)}
    </div>
    <div className="panel board-box">
      <div className="row"><Skel w={18} h={18}/><Skel w={100} h={16}/><Skel w="22%"/></div>
      <div className="service-grid">
        {[38,46,55,35,49,42].map(width => <div className="service-line" key={width}>
          <div className="sk-between"><Skel w={width+"%"} h={14}/><Skel w="19%"/></div>
          <div className="service-strip"><Skel h={25}/></div>
          <div className="service-note"><Skel w="12%" h={9}/><Skel w="32%" h={9}/><Skel w="8%" h={9}/></div>
        </div>)}
      </div>
    </div>
  </div>;
}

export function PublicBoardSkeleton() {
  return <main className="public-board sk-loading">
    <header className="board-top"><div>
      <Skel w={35} h={35}/><Skel w={116} h={18}/><div className="grow"/><Skel w={72} h={30}/>
    </div></header>
    <div className="board-wrap">
      <div className="board-head"><Skel w="min(48%, 280px)" h={28}/><Skel w="min(40%, 185px)"/></div>
      <BoardContentSkeleton/>
    </div>
  </main>;
}

export function BoardListSkeleton() {
  return <div {...busy} className="sk-loading sk-board-content">
    {[1,2,3].map(i => <div key={i} className="panel board-entry sk-pair">
      <div className="sk-between"><Skel w="min(55%, 240px)" h={18}/><Skel w={50}/></div>
      <Skel w="min(85%, 330px)"/><Skel w="min(92%, 410px)" h={30}/>
    </div>)}
  </div>;
}
