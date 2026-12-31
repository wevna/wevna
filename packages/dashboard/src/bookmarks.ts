import type { CapturedEvent } from "@wevna/protocol";
import { summarizeEvent } from "./summarize-event.ts";

// A marked place in a recording. `position` means what it means everywhere in
// replay: how many events have happened. A finished recording never changes,
// so the number keeps pointing at the same moment.
export interface Bookmark {
  position: number;
  label: string;
}

const STORAGE_PREFIX = "wevna:bookmarks:";
const MAX_LABEL_LENGTH = 80;

// Adds a bookmark, keeping the list in playback order. One per position:
// marking the same place twice leaves the existing label alone.
export function addBookmark(bookmarks: readonly Bookmark[], bookmark: Bookmark): Bookmark[] {
  if (bookmarks.some((existing) => existing.position === bookmark.position)) {
    return [...bookmarks];
  }
  return [...bookmarks, bookmark].sort((a, b) => a.position - b.position);
}

export function removeBookmark(bookmarks: readonly Bookmark[], position: number): Bookmark[] {
  return bookmarks.filter((bookmark) => bookmark.position !== position);
}

export function renameBookmark(
  bookmarks: readonly Bookmark[],
  position: number,
  label: string,
): Bookmark[] {
  return bookmarks.map((bookmark) =>
    bookmark.position === position
      ? { ...bookmark, label: label.slice(0, MAX_LABEL_LENGTH) }
      : bookmark,
  );
}

// A starting label from the event the replay is stopped on, so a bookmark is
// recognisable without having to be named.
export function defaultBookmarkLabel(event: CapturedEvent | undefined): string {
  if (!event) {
    return "Start";
  }
  const { method, route, url } = event.attributes;
  const target = [method, route ?? url].filter((part) => typeof part === "string").join(" ");
  const detail = target || summarizeEvent(event);
  return (detail ? `${event.kind} · ${detail}` : event.kind).slice(0, MAX_LABEL_LENGTH);
}

function isBookmark(value: unknown): value is Bookmark {
  const candidate = value as Partial<Bookmark> | null;
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    Number.isInteger(candidate.position) &&
    (candidate.position as number) >= 0 &&
    typeof candidate.label === "string"
  );
}

// Bookmarks live in this browser, keyed by the recording's session id. The
// recording file is never written to. Storage can be unavailable or hold
// something unexpected, and neither is worth breaking a replay over.
export function loadBookmarks(sessionId: string): Bookmark[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_PREFIX + sessionId) ?? "[]");
    return Array.isArray(parsed)
      ? parsed
          .filter(isBookmark)
          .reduce<Bookmark[]>((bookmarks, bookmark) => addBookmark(bookmarks, bookmark), [])
      : [];
  } catch {
    return [];
  }
}

export function saveBookmarks(sessionId: string, bookmarks: readonly Bookmark[]): void {
  try {
    if (bookmarks.length === 0) {
      localStorage.removeItem(STORAGE_PREFIX + sessionId);
    } else {
      localStorage.setItem(STORAGE_PREFIX + sessionId, JSON.stringify(bookmarks));
    }
  } catch {
    // Private mode or a full quota: the bookmarks still work until reload.
  }
}
