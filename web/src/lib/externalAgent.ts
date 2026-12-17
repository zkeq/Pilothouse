import guide from "virtual:external-agent-guide";

export const keysPath = "/api/external-agent/keys";
export const externalPath = "/api/v1/external-agent";

export type ExternalKey = {
  id: string;
  name: string;
  scope: "panel" | "ops";
  credentials: string[];
  createdAt: string;
  expiresAt: string;
  lastUsed?: string;
};
export type Credential = { id: string; name: string; kind: string; target: string };
export type ExternalAccess = { keys: ExternalKey[]; credentials: Credential[] };

export function agentDocs(base: string, scope?: ExternalKey["scope"]) {
  const suffix = scope === "panel" ? "?scope=panel" : "";
  return [
    { label:"SKILL.md", url:base+"/SKILL.md"+suffix },
    { label:"运维协议", url:base.slice(0,-externalPath.length)+"/api/protocol.md" },
    { label:"接口文档", url:base+"/docs.md"+suffix },
    { label:"接口规范", url:base+"/schema" },
  ];
}

export function agentPrompt(base: string, key: ExternalKey | undefined, token: string, task: string) {
  const [common, sections] = guide.split("<!-- ops -->");
  const [ops, end] = sections.split("<!-- endops -->");
  const restricted = key?.scope === "panel";
  const instructions = common + (restricted ?
    "\n### 权限边界\n本密钥仅用于面板编辑。服务器接入、安装工具、命令、项目记忆、采集器、告警、通知和运维动作需要用户授予服务器运维权限。完整工作流程见 /api/protocol.md。\n" : ops) + end;
  return [
    "使用 Pilothouse 运维面板 API 完成我指定的任务。",
    ...(task.trim() ? ["任务："+task.trim()] : []),
    "",
    ...agentDocs(base,key?.scope).map(d=>d.label+"："+d.url),
    "API 根地址："+base,
    "项目和服务器列表："+base+"/overview",
    "首页看板："+base+"/boards/overview",
    "自定义组件请先调用 ph_get_widget，使用 ph_preview_widget 核对数据，再由 ph_update_widget_view 保存 JSX、数据绑定和尺寸。",
    "请求头：Authorization: Bearer "+token,
    "凭证到期："+(key?.expiresAt || "生成后 30 天"),
    "权限："+(!key ? "下方展示全部操作，实际权限以生成的 SK 为准" : (restricted ? "面板编辑" : "服务器运维和面板编辑")+"，已授权读取 "+key.credentials.length+" 项服务凭据"),
    "只在上述 API 根地址下使用该凭证。运维协议可以匿名读取。不得记录或转发密钥。",
    "",
    instructions.trim(),
  ].join("\n");
}
