import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpCircle, RefreshCw, Loader2 } from "lucide-react";
import { get, post, ApiError } from "../lib/api";
import { activeConnection } from "../lib/conn";
import { useSettings } from "../lib/queries";
import { copyText } from "./AgentSteps";

const bootstrap = "curl -fsSL https://server-management-cli.netlify.app/upgrade.sh | sudo bash";
type Update = {current:string; latest?:string; available:boolean; phase:string; message?:string; target?:string; reason?:string};
const running = (s?: Update) => !!s && ["starting","checking","downloading","verifying","restarting"].includes(s.phase);

export function ServerUpdate() {
  const {data: settings} = useSettings();
  const qc = useQueryClient();
  const conn = activeConnection();
  const key = "ph.upgrade."+conn?.id;
  const [target,setTarget]=useState(()=>sessionStorage.getItem(key)||"");
  const [error,setError]=useState("");
  const [sending,setSending]=useState(false);
  const queryKey=["update",conn?.id];
  const check=useQuery({
    queryKey, enabled:!!settings?.updateAPI && !sending,
    queryFn:()=>get<Update>("/api/update"+(target?"":"?check=1")),
    refetchInterval:q=>running(q.state.data)||target ? 2000 : false,
    refetchOnMount:"always",retry:false
  });
  const state=check.data;
  const busy=!!target || running(state) || sending;
  const failed=state?.phase==="failed" || state?.phase==="rolled_back";
  const done=state?.phase==="done" && state.current===state.target;
  function track(value:string) {
    if (value) sessionStorage.setItem(key,value);
    else sessionStorage.removeItem(key);
    setTarget(value);
  }
  useEffect(()=>{
    if(!target || sending) return;
    if(done || failed || (state?.phase==="idle" && state.current===target)){
      track("");
      qc.invalidateQueries({queryKey:["settings"]});
      return;
    }
    const timer=window.setTimeout(()=>{track("");setError("升级状态暂时无法确认，请重新检查版本。")}, 600000);
    return ()=>window.clearTimeout(timer);
  },[target,sending,done,failed,state?.current,state?.phase,qc]);
  useEffect(()=>{
    if(!running(state) || target || sending) return;
    if(state?.target) track(state.target);
  },[state,target,sending]);
  if(!settings) return <span>读取版本中…</span>;
  const upgrade=async()=>{
    if(!state?.latest || busy)return;
    setError("");setSending(true);track(state.latest);
    await qc.cancelQueries({queryKey});
    try{
      const s=await post<Update>("/api/update",{version:state.latest});
      qc.setQueryData(queryKey,s);
    }catch(e) {
      if(e instanceof ApiError && e.status===0) qc.removeQueries({queryKey});
      else {track("");setError((e as Error).message)}
    }finally{setSending(false)}
  };
  return <div className="update-box">
    <div className="row wrap">
      <div className="grow">当前版本　<code>{state?.current || settings.version}</code></div>
      {conn?.kind==="demo" && <small className="muted">演示，不更新真实服务器</small>}
      {settings.updateAPI && !busy && <button className="btn sm" disabled={check.isFetching} onClick={()=>{setError("");check.refetch()}}><RefreshCw size={14} className={check.isFetching?"spin":""}/>检查更新</button>}
    </div>
    {!settings.updateAPI ? <>
      <span>此版本尚无升级接口，聊天可照常使用。首次在服务器终端执行下面一行，之后可在这里直接升级。</span>
      <div className="row wrap"><code className="grow">{bootstrap}</code><button className="btn sm" onClick={()=>copyText(bootstrap)}>复制命令</button></div>
    </> : busy ? <div className="row" role="status"><Loader2 className="spin" size={15}/>{check.error?"等待服务重新连接…":running(state)?state?.message:"正在确认升级进度…"}</div> :
    <>
      {state?.reason && <span>{state.reason}</span>}
      {failed && <span className="danger">{state.message}</span>}
      {done && <div className="row wrap"><span className="grow">{state.message}</span><button className="btn sm" onClick={()=>location.reload()}>刷新客户端</button></div>}
      {state?.available && state.latest ? <div className="row wrap">
        <div className="grow">新版本　<code>{state.latest}</code><small>升级会短暂重启服务并中断当前 Agent 任务，保留原配置和数据。</small></div>
        <button className="btn primary" onClick={upgrade}><ArrowUpCircle size={16}/>一键升级</button>
      </div> : state?.latest && !done && !failed ? <span>当前已是最新版本</span> : null}
      {(error || check.error) && <span className="danger">{error || check.error?.message}</span>}
    </>}
  </div>;
}
