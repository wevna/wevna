import type { CapturedEvent, Envelope } from "@wevna/protocol";
import { getEventKindCategory } from "./event-kind-category.ts";
import { summarizeEvent } from "./summarize-event.ts";

export interface EventRowProps {
  event: Envelope<CapturedEvent>;
  selected: boolean;
  onSelect: () => void;
  // Set when only part of the list is rendered, so a screen reader still
  // announces "item 4,210 of 10,000" rather than counting what is in the DOM.
  position?: { index: number; total: number };
}

export function EventRow({ event, selected, onSelect, position }: EventRowProps) {
  const { kind, occurredAt } = event.payload;
  const className = selected ? "event-row event-row--selected" : "event-row";

  return (
    <li
      className={className}
      data-kind-category={getEventKindCategory(kind)}
      aria-posinset={position?.index}
      aria-setsize={position?.total}
    >
      <button type="button" className="event-row__button" onClick={onSelect}>
        <span className="event-row__kind">{kind}</span>
        <span className="event-row__time">{new Date(occurredAt).toLocaleTimeString()}</span>
        <span className="event-row__summary">{summarizeEvent(event.payload)}</span>
      </button>
    </li>
  );
}
