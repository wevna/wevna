export interface VirtualWindowInput {
  count: number;
  rowHeight: number;
  viewportHeight: number;
  scrollTop: number;
  // Extra rows kept on each side, so a fast scroll or a Tab past the edge
  // lands on a row that is already there.
  overscan: number;
}

export interface VirtualWindow {
  // Half-open: rows [start, end) are rendered.
  start: number;
  end: number;
  paddingTop: number;
  paddingBottom: number;
}

// Which rows of a fixed-row-height list to render, and how much empty space
// stands in for the rest so the scrollbar keeps its true size.
export function computeVirtualWindow({
  count,
  rowHeight,
  viewportHeight,
  scrollTop,
  overscan,
}: VirtualWindowInput): VirtualWindow {
  const visible = Math.ceil(viewportHeight / rowHeight) + 1;
  // scrollTop can briefly point past the end: the list just got shorter (a
  // filter was typed) and the browser has not clamped the scroll yet.
  const maxFirst = Math.max(0, count - visible);
  const first = Math.min(Math.max(0, Math.floor(scrollTop / rowHeight)), maxFirst);
  const start = Math.max(0, first - overscan);
  const end = Math.min(count, first + visible + overscan);
  return {
    start,
    end,
    paddingTop: start * rowHeight,
    paddingBottom: (count - end) * rowHeight,
  };
}
