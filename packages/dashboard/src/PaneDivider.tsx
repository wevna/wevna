import type { KeyboardEvent, PointerEvent } from "react";
import type { DividerIndex, PaneWeights } from "./pane-widths.ts";

const KEYBOARD_STEP_PX = 24;

export interface PaneDividerProps {
  divider: DividerIndex;
  label: string;
  weights: PaneWeights;
  onMove: (divider: DividerIndex, leftWidth: number, sharedWidth: number) => void;
  onReset: () => void;
}

// The panes on either side, measured when needed: their real widths depend on
// the window and on the grid's minimums, not only on the weights.
function measure(separator: HTMLElement): { start: number; left: number; shared: number } {
  const left = separator.previousElementSibling?.getBoundingClientRect();
  const right = separator.nextElementSibling?.getBoundingClientRect();
  if (!left || !right) {
    return { start: 0, left: 0, shared: 0 };
  }
  return { start: left.left, left: left.width, shared: left.width + right.width };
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
    const { start, shared } = measure(event.currentTarget);
    onMove(divider, event.clientX - start, shared);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const { left, shared } = measure(event.currentTarget);
    onMove(
      divider,
      left + (event.key === "ArrowRight" ? KEYBOARD_STEP_PX : -KEYBOARD_STEP_PX),
      shared,
    );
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
