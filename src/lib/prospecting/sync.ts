import "server-only";

import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { gmailGet } from "./gmail";
import { createOpportunity, syncMessages, type IncomingMessage } from "./store";

/**
 * Gmail → Firestore sync for the prospecting mailbox. The site owns Gmail now,
 * so this reads new messages, parses them, associates each thread to an
 * opportunity (by Gmail threadId, then by a contact email, else creates one),
 * and upserts the thread via store.syncMessages (which recomputes the
 * denormalized fields). Bounces and auto-responders are flagged, not counted as
 * human replies.
 */

const SYSTEM = { kind: "system" } as const;
const META = adminDb.doc("prospectingMeta/sync");
const COLLECTION = "opportunities";
/** First run looks back this far (history proper is seeded from the CSV import). */
const FIRST_RUN_LOOKBACK_MS = 2 * 86_400_000;

type GmailHeader = { name: string; value: string };
type GmailPart = { mimeType?: string; body?: { data?: string }; parts?: GmailPart[] };
type GmailMessage = {
  id: string;
  threadId: string;
  snippet?: string;
  internalDate?: string;
  labelIds?: string[];
  payload?: GmailPart & { headers?: GmailHeader[] };
};

const header = (headers: GmailHeader[] | undefined, name: string): string | null =>
  headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

/** Extract a bare email address from a "Name <addr>" header value. */
function addr(v: string | null): string | null {
  if (!v) return null;
  const m = v.match(/<([^>]+)>/);
  return (m ? m[1] : v).trim().toLowerCase();
}

function allAddrs(v: string | null): string[] {
  if (!v) return [];
  return v
    .split(",")
    .map((p) => addr(p) ?? "")
    .filter(Boolean);
}

/** Decode the first text/plain part (base64url) walking the MIME tree. */
function extractBody(part: GmailPart | undefined): string | null {
  if (!part) return null;
  if (part.mimeType === "text/plain" && part.body?.data) {
    return Buffer.from(part.body.data, "base64").toString("utf8");
  }
  for (const p of part.parts ?? []) {
    const found = extractBody(p);
    if (found) return found;
  }
  // Fall back to any body data (e.g. a lone text/html) if no text/plain.
  if (part.body?.data) return Buffer.from(part.body.data, "base64").toString("utf8");
  return null;
}

function isBounce(from: string | null, subject: string | null, contentType: string | null): boolean {
  const f = (from ?? "").toLowerCase();
  if (f.includes("mailer-daemon") || f.includes("postmaster")) return true;
  if ((contentType ?? "").toLowerCase().includes("report-type=delivery-status")) return true;
  return /delivery status notification|undeliverable|mail delivery (failed|subsystem)|returned mail/i.test(
    subject ?? "",
  );
}

function isAutoResponder(headers: GmailHeader[] | undefined, subject: string | null): boolean {
  const autoSubmitted = (header(headers, "Auto-Submitted") ?? "").toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  const precedence = (header(headers, "Precedence") ?? "").toLowerCase();
  if (precedence === "auto_reply") return true;
  if (header(headers, "X-Autoreply") || header(headers, "X-Autorespond")) return true;
  return /out of office|automatic reply|auto[- ]?reply|away from (the|my) office/i.test(subject ?? "");
}

type ParsedMessage = IncomingMessage & { participants: string[]; threadId: string };

function parseMessage(msg: GmailMessage, selfEmail: string): ParsedMessage {
  const headers = msg.payload?.headers;
  const from = addr(header(headers, "From"));
  const to = allAddrs(header(headers, "To"));
  const cc = allAddrs(header(headers, "Cc"));
  const subject = header(headers, "Subject");
  const rfcMessageId = header(headers, "Message-ID") ?? header(headers, "Message-Id");
  const contentType = header(headers, "Content-Type");
  const direction: "in" | "out" = from === selfEmail.toLowerCase() ? "out" : "in";
  const sentAt = msg.internalDate ? Number(msg.internalDate) : undefined;
  const body = extractBody(msg.payload);

  return {
    gmailMessageId: msg.id,
    rfcMessageId,
    threadId: msg.threadId,
    direction,
    from,
    to,
    cc,
    subject,
    body,
    snippet: msg.snippet ?? null,
    sentAt,
    isBounce: direction === "in" && isBounce(from, subject, contentType),
    isAutoResponder: direction === "in" && isAutoResponder(headers, subject),
    participants: [from ?? "", ...to, ...cc].filter((e) => e && e !== selfEmail.toLowerCase()),
  };
}

type OppIndex = { byThread: Map<string, string>; byEmail: Map<string, string> };

async function buildIndex(): Promise<OppIndex> {
  const snap = await adminDb.collection(COLLECTION).get();
  const byThread = new Map<string, string>();
  const byEmail = new Map<string, string>();
  for (const d of snap.docs) {
    const data = d.data();
    for (const t of (data.threadIds ?? []) as string[]) byThread.set(t, d.id);
    for (const c of (data.contacts ?? []) as { email?: string }[]) {
      if (c.email) byEmail.set(c.email.toLowerCase(), d.id);
    }
  }
  return { byThread, byEmail };
}

export type SyncResult = { scanned: number; threads: number; created: number; lastSyncAt: number };

/** Run one sync pass. Returns a summary and advances `lastSyncAt`. */
export async function runSync(): Promise<SyncResult> {
  const selfEmail = (process.env.GMAIL_DELEGATED_USER ?? "").toLowerCase();
  const metaSnap = await META.get();
  const prev = metaSnap.data()?.lastSyncAt as Timestamp | undefined;
  const sinceMs = prev ? prev.toMillis() : Date.now() - FIRST_RUN_LOOKBACK_MS;
  const runStartedMs = Date.now();

  // List message ids since the last sync (small overlap is fine; upsert dedups).
  const q = `after:${Math.floor(sinceMs / 1000)}`;
  const ids: string[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page++) {
    const qs = new URLSearchParams({ q, maxResults: "100", ...(pageToken ? { pageToken } : {}) });
    const resp = await gmailGet<{ messages?: { id: string }[]; nextPageToken?: string }>(`/messages?${qs}`);
    for (const m of resp.messages ?? []) ids.push(m.id);
    if (!resp.nextPageToken) break;
    pageToken = resp.nextPageToken;
  }

  // Fetch + parse each message, grouped by thread.
  const byThread = new Map<string, ParsedMessage[]>();
  for (const id of ids) {
    const msg = await gmailGet<GmailMessage>(`/messages/${id}?format=full`);
    const parsed = parseMessage(msg, selfEmail);
    const arr = byThread.get(parsed.threadId) ?? [];
    arr.push(parsed);
    byThread.set(parsed.threadId, arr);
  }

  const index = await buildIndex();
  let created = 0;

  for (const [threadId, messages] of byThread) {
    // Associate: by threadId, then by any participant email.
    let oppId = index.byThread.get(threadId);
    if (!oppId) {
      for (const m of messages) {
        for (const p of m.participants) {
          const hit = index.byEmail.get(p);
          if (hit) {
            oppId = hit;
            break;
          }
        }
        if (oppId) break;
      }
    }

    if (!oppId) {
      // New opportunity seeded from the first external participant.
      const seed = messages.find((m) => m.participants.length)?.participants[0] ?? null;
      const opp = await createOpportunity(
        { stage: "cold", contacts: seed ? [{ email: seed }] : [], threadIds: [threadId] },
        SYSTEM,
      );
      oppId = opp.id;
      index.byThread.set(threadId, oppId);
      if (seed) index.byEmail.set(seed, oppId);
      created += 1;
    } else if (!index.byThread.has(threadId)) {
      // Matched by email but this thread isn't registered yet — attach it.
      await adminDb.doc(`${COLLECTION}/${oppId}`).update({ threadIds: FieldValue.arrayUnion(threadId) });
      index.byThread.set(threadId, oppId);
    }

    await syncMessages(oppId, messages, SYSTEM);
  }

  await META.set({ lastSyncAt: Timestamp.fromMillis(runStartedMs), updatedAt: FieldValue.serverTimestamp() }, { merge: true });

  return { scanned: ids.length, threads: byThread.size, created, lastSyncAt: runStartedMs };
}

/** The last successful sync time (ms epoch), or null. */
export async function getLastSyncAt(): Promise<number | null> {
  const snap = await META.get();
  const ts = snap.data()?.lastSyncAt as Timestamp | undefined;
  return ts ? ts.toMillis() : null;
}
