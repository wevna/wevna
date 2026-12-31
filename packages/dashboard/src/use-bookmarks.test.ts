import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultBookmarkLabel } from "./bookmarks.ts";
import { useBookmarks } from "./use-bookmarks.ts";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("useBookmarks", () => {
  it("keeps bookmarks in playback order, one per position", () => {
    const { result } = renderHook(() => useBookmarks("s1"));
    act(() => result.current.add({ position: 9, label: "late" }));
    act(() => result.current.add({ position: 2, label: "early" }));
    act(() => result.current.add({ position: 9, label: "again" }));

    expect(result.current.bookmarks).toEqual([
      { position: 2, label: "early" },
      { position: 9, label: "late" },
    ]);
  });

  it("remembers them per recording", () => {
    const first = renderHook(() => useBookmarks("s1"));
    act(() => first.result.current.add({ position: 3, label: "here" }));
    act(() => first.result.current.rename(3, "renamed"));
    first.unmount();

    expect(renderHook(() => useBookmarks("s1")).result.current.bookmarks).toEqual([
      { position: 3, label: "renamed" },
    ]);
    expect(renderHook(() => useBookmarks("s2")).result.current.bookmarks).toEqual([]);
  });

  it("does nothing without a recording", () => {
    const { result } = renderHook(() => useBookmarks(undefined));
    act(() => result.current.add({ position: 1, label: "x" }));

    expect(result.current.bookmarks).toEqual([]);
    expect(localStorage).toHaveLength(0);
  });

  it.each(["not json", "{}", '[{"position":-1,"label":"a"},{"position":1},null]'])(
    "ignores unusable stored data: %s",
    (stored) => {
      localStorage.setItem("wevna:bookmarks:s1", stored);
      expect(renderHook(() => useBookmarks("s1")).result.current.bookmarks).toEqual([]);
    },
  );

  it("still works for the visit when storage refuses writes", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const { result } = renderHook(() => useBookmarks("s1"));
    act(() => result.current.add({ position: 1, label: "a" }));
    act(() => result.current.add({ position: 2, label: "b" }));

    expect(result.current.bookmarks).toHaveLength(2);
  });
});

describe("defaultBookmarkLabel", () => {
  const event = (kind: string, attributes: Record<string, unknown>) => ({
    id: "e",
    kind,
    occurredAt: 0,
    attributes,
  });

  it("describes the event the replay is stopped on", () => {
    expect(defaultBookmarkLabel(undefined)).toBe("Start");
    expect(defaultBookmarkLabel(event("http.request", { method: "GET", route: "/users" }))).toBe(
      "http.request · GET /users",
    );
    expect(defaultBookmarkLabel(event("console.log", { message: "hi" }))).toBe("console.log · hi");
    expect(defaultBookmarkLabel(event("sql.query", {}))).toBe("sql.query");
  });
});
