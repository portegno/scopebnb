/**
 * Turn a Gmail message payload into legible plain text with real paragraph
 * breaks. Prefers the text/plain part; falls back to converting text/html
 * (block tags become line breaks, entities are decoded) so HTML-only mail
 * doesn't collapse into one blob. Shared by the live sync and the CSV backfill.
 */

export type GmailBodyPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailBodyPart[];
};

const b64url = (data: string): string =>
  Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

const NAMED_ENTITIES: Record<string, string> = {
  "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">",
  "&quot;": '"', "&#39;": "'", "&apos;": "'", "&mdash;": "-", "&ndash;": "-",
  "&hellip;": "...", "&rsquo;": "'", "&lsquo;": "'", "&ldquo;": '"', "&rdquo;": '"',
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&[a-zA-Z]+;|&#39;/g, (m) => NAMED_ENTITIES[m] ?? m);
}
function safeCodePoint(n: number): string {
  try {
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  } catch {
    return "";
  }
}

function htmlToText(html: string): string {
  let t = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(td|th)>/gi, "\t")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|ul|ol|section|article|header|footer)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  t = decodeEntities(t);
  // HTML whitespace is insignificant: collapse runs of spaces/tabs.
  t = t.replace(/[ \t]+/g, " ");
  return t;
}

function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/g, "")) // trim trailing whitespace per line
    .join("\n")
    .replace(/\n{3,}/g, "\n\n") // at most one blank line between paragraphs
    .trim();
}

function findPart(part: GmailBodyPart | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return b64url(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found) return found;
  }
  return null;
}

/** Legible body text from a Gmail payload, or null if none found. */
export function extractEmailBody(payload: GmailBodyPart | undefined): string | null {
  if (!payload) return null;
  const plain = findPart(payload, "text/plain");
  if (plain && plain.trim()) return normalize(plain);
  const html = findPart(payload, "text/html");
  if (html && html.trim()) return normalize(htmlToText(html));
  // Last resort: a lone part with data and no recognized mime.
  if (payload.body?.data) return normalize(b64url(payload.body.data));
  return null;
}
