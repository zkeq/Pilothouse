import { AgentChat } from "../components/AgentChat";
import { useAgentStatus, useSettings } from "../lib/queries";
import { Link } from "react-router-dom";

export default function AgentPage() {
  const { data: settings } = useSettings();
  const { data: status } = useAgentStatus();
  const needsModel = settings && (!settings.model || !settings.modelBaseUrl);
  return (
    <div className="agent-page">
      {needsModel && (
        <div className="notice warning" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span>还没有配置模型。填写 Base URL 与 API Key 后会自动获取可用模型。</span>
          <Link to="/settings" className="btn sm">
            去配置
          </Link>
        </div>
      )}
      {status && status.engine === "builtin" && !needsModel && (
        <div className="notice" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span>oh-my-pi 尚未安装，当前使用内置引擎（可执行命令与全部 Pilothouse 工具）。</span>
          <Link to="/settings" className="btn sm">
            安装 oh-my-pi
          </Link>
        </div>
      )}
      <div className="panel" style={{ flex: 1, minHeight: 420, overflow: "hidden" }}>
        <AgentChat />
      </div>
    </div>
  );
}
