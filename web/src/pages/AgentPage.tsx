import { AgentChat } from "../components/AgentChat";
export default function AgentPage() {
  return (
    <div className="agent-page">
      <div className="panel" style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        <AgentChat />
      </div>
    </div>
  );
}
