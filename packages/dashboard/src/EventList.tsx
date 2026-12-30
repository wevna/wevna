import type { CapturedEvent, Envelope } from "@wevna/protocol";
import { useLayoutEffect, useRef, useState } from "react";
import { EventRow } from "./EventRow.tsx";
import { computeVirtualWindow } from "./virtual-window.ts";

export interface EventListProps {
  events: readonly Envelope<CapturedEvent>[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}

// Up to this many rows are simply all rendered: it is cheap, and it keeps the
// browser's own find-in-page working for an ordinary session.
export const VIRTUALIZE_ABOVE = 200;

const OVERSCAN = 10;
// Used until a real row has been measured (and in jsdom, which never lays
// anything out).
const FALLBACK_ROW_HEIGHT = 30;
const FALLBACK_VIEWPORT_HEIGHT = 320;

export function EventList({ events, selectedId, onSelect }: EventListProps) {
  if (events.length === 0) {
    return <p className="event-list__empty">Waiting for events...</p>;
  }

  return <ScrollingEventList events={events} selectedId={selectedId} onSelect={onSelect} />;
}

// Above the threshold, renders only the rows near the viewport. Every row is one unwrapped line
// (see .event-row__summary in App.css), so they all share one height and the
// window is plain arithmetic. One component for both sizes, so a list that
// grows past the threshold keeps its scroll position.
function ScrollingEventList({ events, selectedId, onSelect }: EventListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [size, setSize] = useState({
    rowHeight: FALLBACK_ROW_HEIGHT,
    viewportHeight: FALLBACK_VIEWPORT_HEIGHT,
  });
  const previousEvents = useRef(events);

  // Row height depends on the user's fonts and zoom, so it is measured, and
  // measured again whenever the list is resized. Deliberately not the last
  // row, which has no bottom border.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const measure = (): void => {
      const rowHeight = list.querySelector("li")?.getBoundingClientRect().height;
      setSize((current) => {
        const next = {
          rowHeight: rowHeight || current.rowHeight,
          viewportHeight: list.clientHeight || current.viewportHeight,
        };
        return next.rowHeight === current.rowHeight &&
          next.viewportHeight === current.viewportHeight
          ? current
          : next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  // Once the live list is full, each new event evicts the oldest one, which
  // would slide the rows under a reader who has scrolled down. Browsers
  // correct for that by watching elements, and these elements come and go, so
  // the row at the top of the viewport is held in place here instead.
  useLayoutEffect(() => {
    const before = previousEvents.current;
    previousEvents.current = events;
    const list = listRef.current;
    if (!list || list.scrollTop === 0 || before[0]?.payload.id === events[0]?.payload.id) {
      return;
    }
    const oldIndex = Math.floor(list.scrollTop / size.rowHeight);
    const anchorId = before[oldIndex]?.payload.id;
    const newIndex = events.findIndex((event) => event.payload.id === anchorId);
    if (newIndex !== -1 && newIndex !== oldIndex) {
      list.scrollTop += (newIndex - oldIndex) * size.rowHeight;
      setScrollTop(list.scrollTop);
    }
  }, [events, size.rowHeight]);

  const virtual = events.length > VIRTUALIZE_ABOVE;
  const { start, end, paddingTop, paddingBottom } = virtual
    ? computeVirtualWindow({ count: events.length, scrollTop, overscan: OVERSCAN, ...size })
    : { start: 0, end: events.length, paddingTop: 0, paddingBottom: 0 };

  return (
    <div
      ref={listRef}
      className={virtual ? "event-list event-list--virtual" : "event-list"}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      {/* The padding has to be on an inner element: on the scrolling one it
          would stretch the box itself past its max-height. */}
      <ul style={{ paddingTop, paddingBottom }}>
        {events.slice(start, end).map((event, index) => (
          <EventRow
            key={event.payload.id}
            event={event}
            selected={event.payload.id === selectedId}
            onSelect={() => onSelect(event.payload.id)}
            position={virtual ? { index: start + index + 1, total: events.length } : undefined}
          />
        ))}
      </ul>
    </div>
  );
}
