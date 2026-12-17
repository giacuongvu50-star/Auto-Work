// Work area and content bounds already account for the operating system's DPI.
export function windowSize(area: { width: number; height: number }) {
  const width = Math.min(area.width, 1720, Math.max(1024, Math.round(area.width * 0.92)));
  const height = Math.min(area.height, 1060, Math.max(640, Math.round(area.height * 0.92)));
  return { width, height, minWidth: Math.min(1024, width), minHeight: Math.min(640, height) };
}

export function workspaceZoom(width: number, height: number) {
  const fit = Math.min(width / 1340, height / 790);
  return Math.max(0.85, Math.min(1, Math.round(fit * 40) / 40));
}

export function nativeViewBounds(rect: import("../shared/browserWorkspace").WorkspaceBounds, zoom: number) {
  const x = Math.round(rect.x * zoom);
  const y = Math.round(rect.y * zoom);
  return { x, y, width: Math.round((rect.x + rect.width) * zoom) - x,
    height: Math.round((rect.y + rect.height) * zoom) - y };
}
