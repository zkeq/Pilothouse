export const boardRanges = {
  "1h": "1 小时", "6h": "6 小时", "12h": "12 小时", "24h": "24 小时",
  "3d": "3 天", "7d": "7 天", "30d": "30 天",
};
export type BoardRange = keyof typeof boardRanges;

export function boardRange(value?: string | null): BoardRange {
  return value && Object.prototype.hasOwnProperty.call(boardRanges, value) ? value as BoardRange : "24h";
}

export function rangeHours(period: BoardRange) {
  return parseInt(period) * (period.endsWith("d") ? 24 : 1);
}
