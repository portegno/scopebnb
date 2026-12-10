import type { Author, Contact, Opportunity, Secs } from "@/lib/prospecting/types";

export const fmtDate = (s: Secs) =>
  s ? new Date(s.seconds * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "—";

export const fmtDateTime = (s: Secs) =>
  s
    ? new Date(s.seconds * 1000).toLocaleString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

/** Short, human label for who made a change. */
export function authorLabel(a: Author | null): string {
  if (!a) return "—";
  if (a.kind === "bot") return "Verónica (bot)";
  if (a.kind === "system") return "Gmail sync";
  return a.email.split("@")[0];
}

/** The headline person for a card: first non-opted-out contact, else first. */
export function primaryContact(o: Opportunity): Contact | null {
  if (!o.contacts.length) return null;
  return o.contacts.find((c) => !c.doNotContact) ?? o.contacts[0];
}

export function clubTitle(o: Opportunity): string {
  if (o.clubName) return o.clubName;
  if (o.nameHints) return o.nameHints;
  const c = primaryContact(o);
  if (c?.email) return c.email;
  return "Unnamed club";
}

/** Whole days since the last message, or null if there has been none. */
export function daysSince(o: Pick<Opportunity, "lastMessageAt">): number | null {
  if (!o.lastMessageAt) return null;
  return Math.floor(Date.now() / 1000 / 86_400 - o.lastMessageAt.seconds / 86_400);
}

export function isOverdue(o: Pick<Opportunity, "nextFollowupAt">): boolean {
  return !!o.nextFollowupAt && o.nextFollowupAt.seconds <= Date.now() / 1000;
}
