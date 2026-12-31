import type { KeyboardEvent, PointerEvent } from "react";
import type { DividerIndex, PaneWeights } from "./pane-widths.ts";

const KEYBOARD_STEP_PX = 24;

export interface PaneDividerProps {
  divider: DividerIndex;
  label: string;
  weights: PaneWeights;
  onMove: (widths: PaneWeights, divider: DividerIndex, leftWidth: number) => void;
  onReset: () => void;
}

// The three panes, measured when needed: their real widths depend on the window
// and on the grid's minimums, not only on the weights.
function measurePanes(separator: HTMLElement): PaneWeights {
  const [requests, timeline, inspector] = [...(separator.parentElement?.children ?? [])]
    .filter((element) => element.getAttribute("role") !== "separator")
    .map((element) => element.getBoundingClientRect().width);
  return [requests ?? 0, timeline ?? 0, inspector ?? 0];
}

// Sits on the line between two panes. Drag it, use the arrow keys while it has
// focus, or double-click to go back to the default layout.
export function PaneDivider({ divider, label, weights, onMove, onReset }: PaneDividerProps) {
  const leftWeight = weights[divider];
  const rightWeight = weights[divider === 0 ? 1 : 2];

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }
    const start = event.currentTarget.previousElementSibling?.getBoundingClientRect().left ?? 0;
    onMove(measurePanes(event.currentTarget), divider, event.clientX - start);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    // Alt or Cmd with an arrow goes back a page, and stays the browser's.
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const widths = measurePanes(event.currentTarget);
    const step = event.key === "ArrowRight" ? KEYBOARD_STEP_PX : -KEYBOARD_STEP_PX;
    onMove(widths, divider, widths[divider] + step);
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: <hr> is a static rule. This is the focusable, movable kind of separator, which has no element of its own.
    <div
      role="separator"
      tabIndex={0}
      className="pane-divider"
      data-divider={divider}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((leftWeight / (leftWeight + rightWeight)) * 100)}
      title="Drag to resize, double-click to reset"
      onPointerDown={(event) => {
        if (event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerMove={handlePointerMove}
      onKeyDown={handleKeyDown}
      onDoubleClick={onReset}
    />
  );
}
