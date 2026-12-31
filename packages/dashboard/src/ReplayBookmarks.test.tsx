import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReplayBookmarks } from "./ReplayBookmarks.tsx";

const bookmarks = [
  { position: 2, label: "login" },
  { position: 7, label: "the slow query" },
];

function renderBookmarks(overrides: Partial<Parameters<typeof ReplayBookmarks>[0]> = {}) {
  const props = {
    bookmarks,
    position: 7,
    onSeek: vi.fn(),
    onRename: vi.fn(),
    onRemove: vi.fn(),
    ...overrides,
  };
  render(<ReplayBookmarks {...props} />);
  return props;
}

describe("ReplayBookmarks", () => {
  it("renders nothing without bookmarks", () => {
    renderBookmarks({ bookmarks: [] });
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("seeks to a bookmark and marks the one the replay is on", () => {
    const { onSeek } = renderBookmarks();
    const first = screen.getByRole("button", { name: "Go to bookmark at event 2" });

    expect(first).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("button", { name: "Go to bookmark at event 7" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    fireEvent.click(first);
    expect(onSeek).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("renames and removes", () => {
    const { onRename, onRemove } = renderBookmarks();

    fireEvent.change(screen.getByDisplayValue("login"), { target: { value: "sign in" } });
    expect(onRename).toHaveBeenCalledExactlyOnceWith(2, "sign in");
    fireEvent.click(screen.getByRole("button", { name: "Remove bookmark at event 7" }));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(7);
  });
});
