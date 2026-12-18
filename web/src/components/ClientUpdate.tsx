import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, Download, LoaderCircle, RotateCw } from "lucide-react";
import { clientUpdate, clientVersion, type UpdateAction, type UpdateState } from "../lib/native";

const active = new Set(["checking", "downloading", "cancelling", "verifying"]);
const mb = (n: number) => (n / 1048576).toFixed(2) + " MB";

export default function ClientUpdate() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<UpdateState | null>(null);
  const timer = useRef<number>();
  const generation = useRef(0);
  const automatic = useRef(false);
  const started = useRef(false);

  const run = useCallback(async (action: UpdateAction) => {
    const id = ++generation.current;
    window.clearTimeout(timer.current);
    if (action === "check" && !automatic.current) setState({phase:"checking"});
    if (action === "download") setState(s => ({...s, phase:"downloading"}));
    if (action === "cancel") setState(s => ({...s, phase:"cancelling"}));
    let next: UpdateState;
    try {
      next = await clientUpdate(action);
    } catch {
      next = { phase: "failed" };
    }
    if (id !== generation.current) return;
    // Automatic checks stay quiet until there is an actual offer.
    if (next.phase === "cancelled" || (automatic.current && !["available","downloading","ready","verifying"].includes(next.phase))) {
      setState(null);
    } else {
      automatic.current = false;
      setState(next);
    }
    if (active.has(next.phase)) timer.current = window.setTimeout(() => run("status"), 160);
  }, []);

  useEffect(() => {
    const check = (silent: boolean) => {
      if (silent && (document.hidden || dialog.current?.open)) return;
      started.current = true;
      automatic.current = silent;
      void run("check");
    };
    const manual = () => check(false);
    const start = window.setTimeout(() => { if (!started.current) check(true); }, 10000);
    const daily = window.setInterval(() => check(true), 86400000);
    const resume = () => { if (!started.current && !document.hidden) check(true); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("ph.checkUpdate", manual);
    return () => {
      ++generation.current;
      window.clearTimeout(timer.current);
      window.clearTimeout(start);
      window.clearInterval(daily);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("ph.checkUpdate", manual);
    };
  }, [run]);

  useEffect(() => {
    if (state && !dialog.current?.open) dialog.current?.showModal();
    if (!state) dialog.current?.close();
  }, [state]);

  const android = document.documentElement.dataset.client === "android";
  const { phase, version, received = 0, total = 0, notes } = state ?? {phase:"current"};
  const progress = total > 0 ? Math.min(100, Math.floor(received * 100 / total)) : null;
  const busy = active.has(phase);
  const error = phase === "disabled" || phase === "failed";
  const title = {
    checking:"正在检查更新", current:"已是最新版本", available:"发现新版本", downloading:"正在下载更新",
    verifying:"正在校验安装包", ready:android ? "安装包已就绪" : "更新已就绪", failed:"更新未完成",
    disabled:"当前无法自动更新", cancelling:"正在取消", cancelled:"已取消",
  }[phase];
  return <dialog className="client-update" aria-labelledby="update-heading" ref={dialog}
    onCancel={e => { e.preventDefault(); if (!busy) setState(null); }}>
    <div className="update-header">
      <span data-error={error}>{busy ? <LoaderCircle className="spin"/> : error ? <CircleAlert/> :
        phase === "available" ? <Download/> : <CheckCircle2/>}</span>
      <div><h2 id="update-heading" role="status">{title}</h2>
        <small>Pilothouse {clientVersion}{version && <>　→　<b>{version}</b></>}</small></div>
    </div>
    {phase === "available" && <p>{notes?.trim().slice(0,1500) || "点击下载后将自动校验更新包，确认后再重启或安装。"}</p>}
    {phase === "ready" && <p>{android ? "签名校验已通过。点击安装后，请在系统窗口中确认。" : "签名校验已通过。重启后即可使用新版，也可以留到下次启动时生效。"}</p>}
    {phase === "failed" && <p>网络连接或安装包校验遇到问题，请检查网络后重试。</p>}
    {phase === "disabled" && <p>请确认应用安装目录可写，或从官网下载新版安装包。</p>}
    {busy && <div className="update-meter">
      <progress aria-label={title} max={100} value={phase === "downloading" && progress !== null ? progress : undefined}/>
      {phase === "downloading" && <div><span>{received || total ? mb(received) : "正在连接下载服务器"}{total > 0 && " / "+mb(total)}</span>
        <strong>{progress !== null && progress+"%"}</strong></div>}
    </div>}
    <footer>
      {busy ? (phase === "checking" || phase === "downloading") &&
        <button className="btn" onClick={() => run("cancel")}>{phase === "checking" ? "取消检查" : "取消下载"}</button>
        : <>
          <button className="btn" onClick={() => setState(null)}>{phase === "available" || phase === "ready" ? "稍后" : "关闭"}</button>
          {phase === "available" && <button className="btn primary" onClick={() => run("download")}><Download size={15}/>下载更新{total > 0 && " · "+mb(total)}</button>}
          {phase === "failed" && <button className="btn primary" onClick={() => run("check")}>重新检查</button>}
          {phase === "ready" && <button className="btn primary" onClick={() => run("install")}><RotateCw size={15}/>{android ? "立即安装" : "立即重启"}</button>}
        </>}
    </footer>
  </dialog>;
}
