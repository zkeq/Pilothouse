import type { StreamEvent } from "./api";
import type { ChatItem } from "./types";

// Apply one paint's worth of events in order. Same ID means an update, never
// a second row. Unchanged rows keep their identities for React.memo.
export function applyChatEvents(items: ChatItem[], events: StreamEvent[]): ChatItem[] {
  if (!events.length) return items;
  const next = items.slice();
  const slots = new Map(items.map((item, i) => [item.id, i]));
  for (const { type, data } of events) {
    const i = slots.get(data.id) ?? next.length;
    const old = next[i];
    if (type === "item") {
      next[i] = data;
    } else if (type === "tool_progress") {
      if (!old?.tool || old.tool.status !== "running") continue;
      next[i] = { ...old, tool: { ...old.tool, result: data.text } };
    } else if (type === "delta") {
      const previous = old?.text || "";
      const start = data.offset ?? previous.length;
      if (previous.length >= start + data.text.length) continue;
      next[i] = {
        ...(old ?? { id: data.id, role: data.role ?? "assistant", at: data.at }),
        streaming: true, text: previous.slice(0, start) + data.text,
      };
    } else continue;
    if (!old) slots.set(data.id, i);
  }
  return next;
}
