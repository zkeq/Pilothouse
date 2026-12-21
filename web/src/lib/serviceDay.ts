export type ServiceDay = { day: number; ok: number; warn: number; down: number };

// A daily display threshold only. Keep the actual sample counts for availability.
export function serviceDayState(sample: ServiceDay | undefined, inspecting = false) {
  if (!sample) return "unknown";
  const issues = sample.warn + sample.down;
  if (issues > 3) return sample.down > 0 ? "down" : "warn";
  return inspecting && issues > 0 ? "warn" : "ok";
}
