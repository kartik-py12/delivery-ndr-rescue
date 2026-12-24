// Splits message text into plain runs and http(s) links, so the chat and the console can render
// payment and voice-call links as anchors without ever injecting HTML. Pure.

export type TextPart = { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
// Sentence punctuation right after a link belongs to the sentence, not the URL.
const TRAILING = /[.,;:!?'")\]}>]+$/;

function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    let url = m[0];
    // Keep a closing bracket that closes one opened inside the URL (e.g. wiki-style paths).
    const trail = url.match(TRAILING)?.[0] ?? "";
    if (trail) {
      let keep = 0;
      if (trail[0] === ")" && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) keep = 1;
      url = url.slice(0, url.length - trail.length + keep);
    }
    const href = safeHref(url);
    if (!href) continue;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push({ kind: "link", text: url, href });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}
