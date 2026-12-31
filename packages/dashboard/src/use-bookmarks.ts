import { useCallback, useEffect, useState } from "react";
import {
  addBookmark,
  type Bookmark,
  loadBookmarks,
  removeBookmark,
  renameBookmark,
  saveBookmarks,
} from "./bookmarks.ts";

export interface UseBookmarksResult {
  bookmarks: readonly Bookmark[];
  add: (bookmark: Bookmark) => void;
  remove: (position: number) => void;
  rename: (position: number, label: string) => void;
}

// `sessionId` is undefined in live mode and until the recording's metadata
// has loaded; there is nothing to bookmark then.
export function useBookmarks(sessionId: string | undefined): UseBookmarksResult {
  const [bookmarks, setBookmarks] = useState<readonly Bookmark[]>([]);

  useEffect(() => {
    setBookmarks(sessionId === undefined ? [] : loadBookmarks(sessionId));
  }, [sessionId]);

  const update = useCallback(
    (next: Bookmark[]) => {
      if (sessionId === undefined) {
        return;
      }
      saveBookmarks(sessionId, next);
      setBookmarks(next);
    },
    [sessionId],
  );

  return {
    bookmarks,
    add: (bookmark) => update(addBookmark(bookmarks, bookmark)),
    remove: (position) => update(removeBookmark(bookmarks, position)),
    rename: (position, label) => update(renameBookmark(bookmarks, position, label)),
  };
}
