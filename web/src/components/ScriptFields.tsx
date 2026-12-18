import { Plus, Trash2 } from "lucide-react";
import { Field } from "./ui";

export const defaultScript = {
  endpoint: "",
  params: '{}',
  code: `function build(event, params, secrets) {
  return {
    method: "POST",
    headers: secrets.token ? { Authorization: "Bearer " + secrets.token } : {},
    body: {
      project: event.project,
      title: event.title,
      message: event.message,
      severity: event.severity
    }
  };
}

function accept(status, data) {
  return status >= 200 && status < 300;
}`,
};

export type Binding = { key: string; value: string; saved?: boolean };

export function secretChanges(rows: Binding[], saved: Record<string, string> = {}) {
  const changes = new Map(Object.keys(saved).map(k => [k, ""]));
  const names = new Set<string>();
  for (const { key, value, saved: bound } of rows) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || names.has(key))
      throw Error("字段名须以字母开头，仅含字母、数字或下划线，且不能重复");
    if (!bound && !value) throw Error("请填写私密字段的值，或移除空行");
    if (!value) changes.delete(key);
    else changes.set(key, value);
    names.add(key);
  }
  return Object.fromEntries(changes);
}

type Props = {
  config: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  bindings: Binding[];
  setBindings: (rows: Binding[]) => void;
  locked: boolean;
};

export function ScriptFields({ config, onChange, bindings, setBindings, locked }: Props) {
  const set = (key: string, value: string) => onChange({ ...config, [key]: value });
  const update = (i: number, change: Partial<Binding>) => setBindings(bindings.map((row, j) => i === j ? { ...row, ...change } : row));
  return <>
    <Field label="请求地址" hint={locked ? "地址已锁定。更换地址前请先移除私密字段并保存。" : "固定的公网 HTTPS 地址，查询参数由脚本生成。"}>
      <input className="input mono" readOnly={locked} placeholder="https://api.example.com/v1/messages" value={config.endpoint ?? ""} onChange={e => set("endpoint", e.target.value.trim())}/>
    </Field>
    <Field label="公开参数 · JSON" hint="适合模板 ID 和业务选项。代码和公开参数对有运维权限的 Agent 可见。">
      <textarea className="textarea mono" rows={2} spellCheck={false} value={config.params ?? "{}"} onChange={e => set("params", e.target.value)}/>
    </Field>
    <div className="field">
      <label>私密字段</label>
      {bindings.map((row, i) => <div key={i} style={{display:"grid", gridTemplateColumns:"minmax(0, 2fr) minmax(0, 3fr) auto", gap:6}}>
        <input className="input mono" aria-label="字段名" readOnly={row.saved} placeholder="token" value={row.key} onChange={e => update(i, {key: e.target.value})}/>
        <input className="input" aria-label="私密值" type="password" autoComplete="new-password" placeholder={row.saved ? "已绑定，留空保留" : "密钥或接收号码"} value={row.value} onChange={e => update(i, {value: e.target.value})}/>
        <button className="btn ghost icon" aria-label="移除私密字段" onClick={() => setBindings(bindings.filter((_, j) => i !== j))}><Trash2 size={15}/></button>
      </div>)}
      <div><button className="btn sm" onClick={() => setBindings([...bindings, {key:"",value:""}])}><Plus size={13}/> 添加私密字段</button></div>
      <span className="hint">仅保存在服务端。脚本可通过 secrets.字段名 读取，请核对请求地址和代码。</span>
    </div>
    <Field label="通知代码 · JavaScript" hint="build 返回请求，返回 null 跳过事件。可选的 accept 需返回 true 确认受理。">
      <textarea className="textarea mono" rows={13} spellCheck={false} autoCapitalize="none" style={{fontSize:13, lineHeight:1.6, tabSize:2}} value={config.code ?? ""} onChange={e => set("code", e.target.value)}/>
    </Field>
    <details className="muted" style={{fontSize:13, overflowWrap:"anywhere", lineHeight:1.8}}>
      <summary style={{cursor:"pointer"}}>事件字段与签名函数</summary>
      <p>event 提供 projectId、project、severity、title、message、at（Unix 秒）和 test。params 为公开参数。</p>
      <p>返回 method、headers、body、query。请求默认使用 POST 和 JSON，query 不带问号。脚本同步执行，不能直接联网。accept(status, data) 接收 2xx 的状态码和 JSON 或文本。</p>
      <p>支持 base64(text)、sha256(text) 和 hmac("sha256", key, text, "hex")。也可用 sha1 和 base64 输出。</p>
    </details>
  </>;
}
