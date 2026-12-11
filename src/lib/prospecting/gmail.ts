import "server-only";

import { readFileSync } from "node:fs";
import { JWT } from "google-auth-library";
import type { OpportunityDetail } from "./types";

/**
 * Gmail access for the prospecting mailbox (veronica@scopeinbortle1.com).
 *
 * The site owns Gmail: it reads threads and sends replies, acting *as* the
 * mailbox through a service account with domain-wide delegation (Workspace).
 * We use google-auth-library (already a dependency via firebase-admin) + the
 * Gmail REST API over fetch, so no extra `googleapis` package is needed.
 *
 * Setup (done once by a Workspace admin):
 *  1. Enable domain-wide delegation on the service account; note its Client ID.
 *  2. Workspace Admin → Security → API controls → Domain-wide delegation: add
 *     that Client ID with scopes gmail.readonly + gmail.send.
 *  3. Set GMAIL_DELEGATED_USER, and GMAIL_SA_KEY (the SA JSON) in production.
 */

const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"];
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type SaKey = { client_email: string; private_key: string };

function loadServiceAccount(): SaKey {
  const raw = process.env.GMAIL_SA_KEY;
  if (raw) {
    const k = JSON.parse(raw) as SaKey;
    return { client_email: k.client_email, private_key: k.private_key };
  }
  // Local dev fallback: the same key the Admin SDK uses.
  const path = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!path) throw new GmailError(503, "Gmail is not configured (no GMAIL_SA_KEY / GOOGLE_APPLICATION_CREDENTIALS)");
  const k = JSON.parse(readFileSync(path, "utf8")) as SaKey;
  return { client_email: k.client_email, private_key: k.private_key };
}

let cached: JWT | null = null;

function client(): JWT {
  if (cached) return cached;
  const subject = process.env.GMAIL_DELEGATED_USER;
  if (!subject) throw new GmailError(503, "GMAIL_DELEGATED_USER is not set");
  const sa = loadServiceAccount();
  cached = new JWT({ email: sa.client_email, key: sa.private_key, scopes: SCOPES, subject });
  return cached;
}

async function authHeader(): Promise<string> {
  let token: string | null | undefined;
  try {
    ({ token } = await client().getAccessToken());
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Most common case before setup: the SA isn't authorized for Gmail yet.
    if (/unauthorized_client|invalid_grant|access_denied/i.test(msg)) {
      throw new GmailError(
        502,
        "Gmail delegation is not authorized yet. In Workspace Admin, grant the service account's Client ID the scopes gmail.readonly + gmail.send.",
      );
    }
    throw new GmailError(502, `Gmail auth failed: ${msg}`);
  }
  if (!token) throw new GmailError(503, "Could not obtain a Gmail access token");
  return `Bearer ${token}`;
}

/** GET a Gmail REST path (relative to the delegated user), returning parsed JSON. */
export async function gmailGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: await authHeader() } });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new GmailError(res.status, `Gmail GET ${path} failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

/** Send a raw RFC822 message (base64url), threaded into `threadId` if given. */
export async function gmailSend(raw: string, threadId?: string | null): Promise<{ id: string; threadId: string }> {
  const res = await fetch(`${API}/messages/send`, {
    method: "POST",
    headers: { Authorization: await authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new GmailError(res.status, `Gmail send failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return (await res.json()) as { id: string; threadId: string };
}

const base64url = (s: string) =>
  Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Build an RFC822 message (text/plain, UTF-8) as a base64url string. */
export function buildRaw(msg: {
  from: string;
  to: string[];
  cc?: string[];
  subject: string;
  inReplyTo?: string | null;
  references?: string | null;
  body: string;
}): string {
  const lines = [
    `From: ${msg.from}`,
    `To: ${msg.to.join(", ")}`,
    msg.cc && msg.cc.length ? `Cc: ${msg.cc.join(", ")}` : null,
    `Subject: ${msg.subject}`,
    msg.inReplyTo ? `In-Reply-To: ${msg.inReplyTo}` : null,
    msg.references ? `References: ${msg.references}` : null,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
  ].filter(Boolean);
  return base64url(`${lines.join("\r\n")}\r\n\r\n${msg.body}`);
}

/**
 * Send a drafted reply in the opportunity's Gmail thread, as the mailbox.
 * Recipients come from the last inbound message (or the opportunity's contacts).
 * Returns the sent message's Gmail id and thread id.
 */
export async function sendReply(
  detail: OpportunityDetail,
  draft: { subject: string | null; body: string },
): Promise<{ id: string; threadId: string; to: string[] }> {
  const from = process.env.GMAIL_DELEGATED_USER as string;
  const inbound = [...detail.messages].reverse().find((m) => m.direction === "in" && !m.isBounce);
  const lastAny = detail.messages[detail.messages.length - 1] ?? null;

  const to =
    (inbound?.from ? [inbound.from] : detail.contacts.filter((c) => !c.doNotContact).map((c) => c.email)).filter(
      Boolean,
    );
  if (to.length === 0) throw new GmailError(422, "No recipient to send to");

  const baseSubject = draft.subject ?? inbound?.subject ?? lastAny?.subject ?? "";
  const subject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`.trim();
  const threadId = lastAny?.threadId ?? detail.threadIds[0] ?? null;
  const inReplyTo = inbound?.rfcMessageId ?? null;

  const raw = buildRaw({ from, to, subject, inReplyTo, references: inReplyTo, body: draft.body });
  const sent = await gmailSend(raw, threadId);
  return { ...sent, to };
}

/**
 * Send a first-contact / campaign message (predefined subject + body) as the
 * mailbox. Unlike sendReply this does NOT prefix "Re:" and does not thread onto
 * an inbound message — recipients are the opportunity's contactable people. If
 * the opportunity already has a thread (e.g. a second campaign touch), the
 * message is threaded into it.
 */
export async function sendCampaign(
  detail: OpportunityDetail,
  msg: { subject: string; body: string },
): Promise<{ id: string; threadId: string; to: string[] }> {
  const from = process.env.GMAIL_DELEGATED_USER as string;
  const to = detail.contacts.filter((c) => !c.doNotContact && !c.isCustomer).map((c) => c.email).filter(Boolean);
  if (to.length === 0) throw new GmailError(422, "No eligible recipient to send to");

  const threadId = detail.threadIds[0] ?? detail.messages[detail.messages.length - 1]?.threadId ?? null;
  const raw = buildRaw({ from, to, subject: msg.subject, body: msg.body });
  const sent = await gmailSend(raw, threadId);
  return { ...sent, to };
}
