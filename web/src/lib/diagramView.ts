export type XY = { x: number; y: number };
export type View = XY & { scale: number };
export type Size = { width: number; height: number };
export const padding = 8;
export const maxZoom = 4;

// Return only the part of the wheel delta inside the drawing. At a boundary
// zero lets the browser scroll the page instead of trapping the wheel.
export function scrollAxis(offset: number, size: number, space: number, delta: number) {
  if (!delta || size+2*padding<=space) return 0;
  return delta>0 ? Math.min(0,Math.max(-delta,space-size-padding-offset)) : Math.max(0,Math.min(-delta,padding-offset));
}

export function initialView(frame: Size, sheet: Size, fit = false, top = false): View {
  const scale = fit ? Math.max(0.01, Math.min(1,
    (frame.width - 2*padding) / sheet.width, (frame.height - 2*padding) / sheet.height)) : 1;
  return {
    x: Math.max(padding, (frame.width - sheet.width * scale) / 2),
    y: top && !fit ? padding : Math.max(padding, (frame.height - sheet.height * scale) / 2),
    scale,
  };
}

// Shrink wide maps, but keep small projects centered at their native size.
export function widthView(frame: Size, sheet: Size): View {
  const available = frame.width - 2 * padding;
  if (available <= 0 || sheet.width <= available) return initialView(frame, sheet);
  const scale = available / sheet.width;
  return { x: padding, y: Math.max(padding, (frame.height - sheet.height * scale) / 2), scale };
}

// Keep a corner reachable even when dragging a small graph across a large viewport.
export function constrain(view: View, frame: Size, sheet: Size): View {
  function axis(position: number, space: number, length: number) {
    const size = length * view.scale;
    const edge = Math.min(48, space / 2, size / 2);
    return Math.min(space - edge, Math.max(edge - size, position));
  }
  return {x: axis(view.x, frame.width, sheet.width), y: axis(view.y, frame.height, sheet.height), scale: view.scale};
}

// The diagram point under the pointer (or pinch midpoint) follows it as the scale changes.
export function transformView(view: View, from: XY, to: XY, factor: number, minimum: number): View {
  const scale = Math.min(maxZoom, Math.max(minimum, view.scale * factor));
  return {
    x: to.x - (from.x - view.x) * scale / view.scale,
    y: to.y - (from.y - view.y) * scale / view.scale,
    scale,
  };
}
