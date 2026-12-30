// How the width of the three-pane row is shared out, as grid `fr` values, so a
// chosen layout keeps its proportions when the window changes size.
export type PaneWeights = readonly [requests: number, timeline: number, inspector: number];

export const DEFAULT_PANE_WEIGHTS: PaneWeights = [1, 1.2, 1.4];

// The same minimums as .dashboard-grid in App.css, which is what enforces them
// when the window shrinks. Repeated here so that dragging past one does not
// store a width the layout then ignores.
export const MIN_PANE_WIDTHS: readonly [number, number, number] = [260, 300, 340];

// The divider between pane 0 and 1, or between 1 and 2.
export type DividerIndex = 0 | 1;

// Moves one divider. Only the two panes beside it change; the third keeps its
// share, which is what makes a drag feel like it moves an edge rather than the
// whole layout.
export function moveDivider(
  weights: PaneWeights,
  divider: DividerIndex,
  // The width wanted for the pane on the left, and the width both panes share.
  leftWidth: number,
  sharedWidth: number,
): PaneWeights {
  const minLeft = MIN_PANE_WIDTHS[divider];
  const maxLeft = sharedWidth - MIN_PANE_WIDTHS[divider === 0 ? 1 : 2];
  // Both panes already at their minimum: there is nowhere to move to.
  if (!(maxLeft > minLeft)) {
    return weights;
  }

  const left = Math.min(maxLeft, Math.max(minLeft, leftWidth)) / sharedWidth;
  const [requests, timeline, inspector] = weights;
  if (divider === 0) {
    const shared = requests + timeline;
    return [shared * left, shared * (1 - left), inspector];
  }
  const shared = timeline + inspector;
  return [requests, shared * left, shared * (1 - left)];
}

// Anything can be in localStorage, including what an older version put there.
export function parsePaneWeights(stored: string | null): PaneWeights | undefined {
  if (stored === null) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return undefined;
  }
  const valid =
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((weight) => typeof weight === "number" && Number.isFinite(weight) && weight > 0);
  return valid ? (value as unknown as PaneWeights) : undefined;
}
