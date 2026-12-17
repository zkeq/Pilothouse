import { useState } from "react";
import { createPortal } from "react-dom";
import { CodeXml } from "lucide-react";
import { post } from "../lib/api";
import { activeConnection } from "../lib/conn";
import { useInvalidate } from "../lib/queries";
import type { Collector } from "../lib/types";
import { Field, Modal, toast } from "./ui";

const github = `python3 - <<'PY'
import json, urllib.request
repo = "facebook/react"
url = "https://api.github.com/repos/" + repo
request = urllib.request.Request(url, headers={"User-Agent": "Pilothouse"})
with urllib.request.urlopen(request, timeout=15) as response:
    data = json.load(response)
print(json.dumps({"metrics": {
    "stars": data["stargazers_count"],
    "forks": data["forks_count"]
}}))
PY`;

export function SourceEditor({projectId,existing}:{projectId:string;existing?:Collector}) {
  const [open,setOpen]=useState(false);
  const [name,setName]=useState(existing?.name??"GitHub 仓库统计");
  const [prefix,setPrefix]=useState(existing?.metricPrefix??"github.");
  const [interval,setIntervalSec]=useState(existing?.interval??3600);
  const [command,setCommand]=useState(existing?.config.command??github);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const invalidate=useInvalidate();
  const demo=activeConnection()?.kind==="demo";
  async function save(){
    if(!demo&&!confirm("确认以 Pilothouse 服务进程的权限在本机运行此脚本，并按计划重复执行？"))return;
    setBusy(true);setError("");
    try{
      const r=await post("/api/projects/"+projectId+"/sources",{id:existing?.id,name,prefix,interval,command,confirmed:true});
      invalidate("project","overview","metrics");
      toast(demo?"已添加演示指标，未执行脚本":r.status==="ok"?"已采集 "+Object.keys(r.values??{}).map(k=>prefix+k).join("、"):"已保存，首次采集异常，请检查采集器");
      setOpen(false);
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <>
    <button className="btn sm" style={existing?{}:{marginBottom:12}} onClick={()=>setOpen(true)}><CodeXml size={15}/>{existing?"编辑脚本":"自定义数据源"}</button>
    {open&&createPortal(<Modal wide title="自定义数据源" onClose={()=>setOpen(false)} footer={<>
      <button className="btn" onClick={()=>setOpen(false)}>取消</button>
      <button className="btn primary" onClick={save} disabled={busy||!name.trim()||!command.trim()||!prefix}>{demo?"添加演示数据":"保存并执行"}</button>
    </>}>
      <div className="studio">
        <div className="studio-fields">
          <Field label="采集器名称"><input className="input" value={name} onChange={e=>setName(e.target.value)}/></Field>
          <Field label="指标前缀"><input className="input" value={prefix} onChange={e=>setPrefix(e.target.value)}/></Field>
          <Field label="周期 · 秒"><input className="input" type="number" min={60} max={86400} value={interval} onChange={e=>setIntervalSec(Number(e.target.value))}/></Field>
        </div>
        <b>Shell 脚本</b>
        <textarea className="input mono" aria-label="采集脚本" spellCheck={false} value={command} onChange={e=>setCommand(e.target.value)}/>
        <small>示例依赖 Python 3。将 repo 换成公开仓库，或自行输出数字或 JSON，如 {'{"metrics":{"stars":123}}'}。在组件编辑器内选择 {prefix}stars 即可使用历史数据。</small>
        <div className="notice">{demo?"演示模式只生成示例数据，不会运行脚本。":"脚本会以服务进程权限在 Pilothouse 主机上定时执行。请先核对代码，凭证请从主机安全配置读取，不要写入脚本或输出。"}</div>
        {error&&<div className="notice error">{error}</div>}
      </div>
    </Modal>,document.body)}
  </>;
}
