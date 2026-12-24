import { describe, expect, it } from "vitest";
import { splitLinks } from "@/lib/links";

describe("splitLinks", () => {
  it("leaves text without links as one plain run", () => {
    expect(splitLinks("Kal shaam theek hai")).toEqual([{ kind: "text", text: "Kal shaam theek hai" }]);
    expect(splitLinks("")).toEqual([]);
  });

  it("finds http and https links and leaves sentence punctuation outside", () => {
    expect(splitLinks("Pay here: https://pay.example.com/l/ab12?x=1. Thanks!")).toEqual([
      { kind: "text", text: "Pay here: " },
      { kind: "link", text: "https://pay.example.com/l/ab12?x=1", href: "https://pay.example.com/l/ab12?x=1" },
      { kind: "text", text: ". Thanks!" },
    ]);
    const parts = splitLinks("(call: http://x.test/call/tok) or https://y.test/a_(b)");
    expect(parts.filter((p) => p.kind === "link").map((p) => p.text)).toEqual(["http://x.test/call/tok", "https://y.test/a_(b)"]);
  });

  it("never links other schemes or markup", () => {
    const parts = splitLinks('javascript:alert(1) <a href="https://evil.test">x</a> ftp://files.test data:text/html,hi');
    const links = parts.filter((p) => p.kind === "link");
    expect(links.map((p) => p.text)).toEqual(["https://evil.test"]);
    expect(parts.map((p) => p.text).join("")).toBe('javascript:alert(1) <a href="https://evil.test">x</a> ftp://files.test data:text/html,hi');
  });

  it("keeps every character of the original text across the parts", () => {
    const s = "Link 1 https://a.test/x, link 2 https://b.test/y; end";
    expect(splitLinks(s).map((p) => p.text).join("")).toBe(s);
  });
});
