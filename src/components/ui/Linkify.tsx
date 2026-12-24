// Renders message text with http(s) URLs as anchors. React elements only: the text is never
// parsed as HTML, so a message can't inject markup.
import { splitLinks } from "@/lib/links";

export function Linkify({ text, className }: { text: string; className?: string }) {
  return (
    <>
      {splitLinks(text).map((p, i) =>
        p.kind === "link" ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className={className ?? "break-all underline underline-offset-2"}>
            {p.text}
          </a>
        ) : (
          p.text
        ),
      )}
    </>
  );
}
