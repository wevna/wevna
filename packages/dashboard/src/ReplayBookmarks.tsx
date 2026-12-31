import type { Bookmark } from "./bookmarks.ts";

export interface ReplayBookmarksProps {
  bookmarks: readonly Bookmark[];
  position: number;
  onSeek: (position: number) => void;
  onRename: (position: number, label: string) => void;
  onRemove: (position: number) => void;
}

// The marked places in the recording being replayed, in playback order.
// Nothing is rendered until there is one.
export function ReplayBookmarks({
  bookmarks,
  position,
  onSeek,
  onRename,
  onRemove,
}: ReplayBookmarksProps) {
  if (bookmarks.length === 0) {
    return null;
  }

  return (
    <ul className="replay-bookmarks" aria-label="Bookmarks">
      {bookmarks.map((bookmark) => (
        <li key={bookmark.position} className="replay-bookmarks__item">
          <button
            type="button"
            className="replay-bookmarks__jump"
            aria-current={bookmark.position === position ? "true" : undefined}
            aria-label={`Go to bookmark at event ${bookmark.position}`}
            onClick={() => onSeek(bookmark.position)}
          >
            {bookmark.position}
          </button>
          <input
            type="text"
            className="replay-bookmarks__label"
            aria-label={`Label for bookmark at event ${bookmark.position}`}
            value={bookmark.label}
            onChange={(event) => onRename(bookmark.position, event.target.value)}
          />
          <button
            type="button"
            className="replay-bookmarks__remove"
            aria-label={`Remove bookmark at event ${bookmark.position}`}
            onClick={() => onRemove(bookmark.position)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
