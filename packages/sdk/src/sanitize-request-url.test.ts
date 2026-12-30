import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sanitizeRequestUrl } from "./sanitize-request-url.js";

describe("sanitizeRequestUrl", () => {
  it.each([
    "/",
    "/orders/42",
    "/orders?page=2&sort=desc",
    "/search?q=a+b%20c&&x=&flag",
    "/books?author=tolkien#chapter",
    "/a/../b?x=%zz",
    "*",
    "",
  ])("returns %j exactly as it was received", (url) => {
    expect(sanitizeRequestUrl(url)).toBe(url);
  });

  it("hides the value and keeps the name and everything around it", () => {
    expect(sanitizeRequestUrl("/reset?user=7&token=s3cr3t&next=/home#top")).toBe(
      "/reset?user=7&token=%5Bredacted%5D&next=/home#top",
    );
  });

  it("hides every value of a repeated name", () => {
    expect(sanitizeRequestUrl("/x?token=one&token=two")).toBe(
      "/x?token=%5Bredacted%5D&token=%5Bredacted%5D",
    );
  });

  it("recognises a name that arrives percent-encoded", () => {
    expect(sanitizeRequestUrl("/x?%74oken=leaked")).not.toContain("leaked");
    expect(sanitizeRequestUrl("/x?user%5Bpassword%5D=leaked")).not.toContain("leaked");
    expect(sanitizeRequestUrl("/x?%zz%74oken=leaked")).not.toContain("leaked");
  });

  it("hides a value that itself contains an equals sign", () => {
    expect(sanitizeRequestUrl("/x?sig=abc==&page=1")).toBe("/x?sig=%5Bredacted%5D&page=1");
  });

  it("removes credentials from an absolute request target", () => {
    expect(sanitizeRequestUrl("http://alice:s3cr3t@example.com/x")).toBe("http://example.com/x");
  });

  it("does not mistake an @ in the path or query for credentials", () => {
    expect(sanitizeRequestUrl("http://example.com/@alice?to=a@b.com")).toBe(
      "http://example.com/@alice?to=a@b.com",
    );
  });
});

describe("conformance with the outgoing URL rules", () => {
  // The fixture is generated from @wevna/plugin-fetch and the Python SDK reads
  // it too. If a rule changes there and not here, this goes red.
  const fixture = JSON.parse(
    readFileSync(
      path.join(import.meta.dirname, "../../plugin-fetch/fixtures/sanitize-url.json"),
      "utf8",
    ),
  ) as { cases: { url: string; sanitized: string }[] };

  it("has cases to check", () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(14);
  });

  it.each(fixture.cases)("$url", ({ url, sanitized }) => {
    expect(sanitizeRequestUrl(url)).toBe(sanitized);
  });
});
