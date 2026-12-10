import "server-only";

import { FieldValue, Timestamp, type DocumentData, type DocumentReference } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { isStage, type Stage } from "./stages";
import { daysSinceContact } from "./rules";
import { sendReply } from "./gmail";
import type {
  Activity,
  ActivityType,
  Author,
  Contact,
  Draft,
  Message,
  MessageDirection,
  Opportunity,
  OpportunityDetail,
  OpportunityFilters,
} from "./types";

const COLLECTION = "opportunities";

// ---------------------------------------------------------------------------
// Serialization (Firestore -> client). Mirrors orders/[id]/route.ts `toSeconds`.
// ---------------------------------------------------------------------------

const toSecs = (v: unknown) => (v instanceof Timestamp ? { seconds: v.seconds } : null);

/** Accept ISO string / epoch seconds or ms / {seconds} / Date and store a Timestamp. */
function toTimestamp(v: unknown): Timestamp | null {
  if (v == null) return null;
  if (v instanceof Timestamp) return v;
  if (v instanceof Date) return Timestamp.fromDate(v);
  if (typeof v === "number") return Timestamp.fromMillis(v < 1e12 ? v * 1000 : v);
  if (typeof v === "object" && v !== null && "seconds" in v) {
    const s = (v as { seconds: unknown }).seconds;
    if (typeof s === "number") return Timestamp.fromMillis(s * 1000);
  }
  if (typeof v === "string") {
    const d = new Date(v.includes("T") || v.includes("-") ? v : Number(v));
    if (!Number.isNaN(d.getTime())) return Timestamp.fromDate(d);
  }
  return null;
}

function asAuthor(v: unknown): Author | null {
  if (v && typeof v === "object" && "kind" in v) {
    const o = v as { kind?: unknown; email?: unknown };
    if (o.kind === "bot") return { kind: "bot" };
    if (o.kind === "system") return { kind: "system" };
    if (o.kind === "human" && typeof o.email === "string") return { kind: "human", email: o.email };
  }
  return null;
}

function serializeOpportunity(id: string, d: DocumentData): Opportunity {
  return {
    id,
    stage: isStage(d.stage) ? d.stage : "new",
    clubName: d.clubName ?? null,
    nameConfirmed: !!d.nameConfirmed,
    nameSource: d.nameSource ?? null,
    nameHints: d.nameHints ?? null,
    country: d.country ?? null,
    region: d.region ?? null,
    city: d.city ?? null,
    macroRegion: d.macroRegion ?? null,
    locationConfidence: d.locationConfidence ?? null,
    website: d.website ?? null,
    landingUrl: d.landingUrl ?? null,
    contacts: Array.isArray(d.contacts) ? (d.contacts as Contact[]) : [],
    summary: d.summary ?? null,
    nextAction: d.nextAction ?? null,
    nextFollowupAt: toSecs(d.nextFollowupAt),
    threadIds: Array.isArray(d.threadIds) ? d.threadIds : [],
    emailsSent: d.emailsSent ?? 0,
    emailsReceived: d.emailsReceived ?? 0,
    lastMessageAt: toSecs(d.lastMessageAt),
    lastMessageDirection: d.lastMessageDirection ?? null,
    awaitingUs: !!d.awaitingUs,
    hasBounce: !!d.hasBounce,
    hasAutoResponderOnly: !!d.hasAutoResponderOnly,
    pendingDraftsCount: d.pendingDraftsCount ?? 0,
    stageSetManually: !!d.stageSetManually,
    stageSetBy: asAuthor(d.stageSetBy),
    createdAt: toSecs(d.createdAt),
    updatedAt: toSecs(d.updatedAt),
    createdBy: asAuthor(d.createdBy),
  };
}

function serializeMessage(id: string, d: DocumentData): Message {
  return {
    id,
    gmailMessageId: d.gmailMessageId ?? null,
    rfcMessageId: d.rfcMessageId ?? null,
    threadId: d.threadId ?? null,
    direction: d.direction === "in" ? "in" : "out",
    from: d.from ?? null,
    to: Array.isArray(d.to) ? d.to : [],
    cc: Array.isArray(d.cc) ? d.cc : [],
    subject: d.subject ?? null,
    body: d.body ?? null,
    snippet: d.snippet ?? null,
    sentAt: toSecs(d.sentAt),
    isBounce: !!d.isBounce,
    isAutoResponder: !!d.isAutoResponder,
  };
}

function serializeDraft(id: string, d: DocumentData): Draft {
  return {
    id,
    subject: d.subject ?? null,
    body: d.body ?? "",
    inReplyToMessageId: d.inReplyToMessageId ?? null,
    status: d.status ?? "pending",
    authoredBy: asAuthor(d.authoredBy) ?? { kind: "bot" },
    sentBy: asAuthor(d.sentBy),
    createdAt: toSecs(d.createdAt),
    sentAt: toSecs(d.sentAt),
    sentMessageId: d.sentMessageId ?? null,
  };
}

function serializeActivity(id: string, d: DocumentData): Activity {
  return {
    id,
    type: (d.type ?? "update") as ActivityType,
    at: toSecs(d.at),
    author: asAuthor(d.author) ?? { kind: "bot" },
    data: (d.data ?? {}) as Record<string, unknown>,
  };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function logActivity(
  ref: DocumentReference,
  type: ActivityType,
  author: Author,
  data: Record<string, unknown> = {},
) {
  await ref.collection("activity").add({ type, author, data, at: FieldValue.serverTimestamp() });
}

/** Recompute the denormalized fields on the opportunity from its subcollections. */
async function recompute(ref: DocumentReference) {
  const [msgSnap, draftSnap] = await Promise.all([
    ref.collection("messages").get(),
    ref.collection("drafts").get(),
  ]);

  const drafts = draftSnap.docs.map((d) => d.data());
  const pendingDraftsCount = drafts.filter((d) => d.status === "pending").length;

  const msgs = msgSnap.docs.map((d) => d.data());
  const bySentDesc = [...msgs].sort(
    (a, b) => (b.sentAt?.toMillis?.() ?? 0) - (a.sentAt?.toMillis?.() ?? 0),
  );

  const emailsSent = msgs.filter((m) => m.direction === "out").length;
  const humanIn = msgs.filter((m) => m.direction === "in" && !m.isBounce && !m.isAutoResponder);
  const emailsReceived = humanIn.length;
  const hasBounce = msgs.some((m) => m.isBounce);
  const anyAutoResponder = msgs.some((m) => m.direction === "in" && m.isAutoResponder);
  const hasAutoResponderOnly = emailsReceived === 0 && anyAutoResponder;

  const last = bySentDesc[0];
  const lastMessageAt = last?.sentAt instanceof Timestamp ? last.sentAt : null;
  const lastMessageDirection = (last?.direction as MessageDirection | undefined) ?? null;
  // "TE ESPERAN": the last message is a human message from them that we haven't answered.
  const awaitingUs = !!last && last.direction === "in" && !last.isBounce && !last.isAutoResponder;

  await ref.update({
    emailsSent,
    emailsReceived,
    hasBounce,
    hasAutoResponderOnly,
    lastMessageAt,
    lastMessageDirection,
    awaitingUs,
    pendingDraftsCount,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type CreateOpportunityInput = {
  stage?: Stage;
  clubName?: string | null;
  nameConfirmed?: boolean;
  nameSource?: string | null;
  nameHints?: string | null;
  country?: string | null;
  region?: string | null;
  city?: string | null;
  macroRegion?: string | null;
  locationConfidence?: string | null;
  website?: string | null;
  landingUrl?: string | null;
  contacts?: Contact[];
  summary?: string | null;
  nextAction?: string | null;
  nextFollowupAt?: unknown;
  threadIds?: string[];
};

export type UpdateOpportunityInput = Partial<Omit<CreateOpportunityInput, "stage">>;

export async function createOpportunity(input: CreateOpportunityInput, author: Author): Promise<Opportunity> {
  const ref = adminDb.collection(COLLECTION).doc();
  const stage = input.stage && isStage(input.stage) ? input.stage : "new";
  await ref.set({
    stage,
    clubName: input.clubName ?? null,
    nameConfirmed: !!input.nameConfirmed,
    nameSource: input.nameSource ?? null,
    nameHints: input.nameHints ?? null,
    country: input.country ?? null,
    region: input.region ?? null,
    city: input.city ?? null,
    macroRegion: input.macroRegion ?? null,
    locationConfidence: input.locationConfidence ?? null,
    website: input.website ?? null,
    landingUrl: input.landingUrl ?? null,
    contacts: input.contacts ?? [],
    summary: input.summary ?? null,
    nextAction: input.nextAction ?? null,
    nextFollowupAt: toTimestamp(input.nextFollowupAt),
    threadIds: input.threadIds ?? [],
    emailsSent: 0,
    emailsReceived: 0,
    lastMessageAt: null,
    lastMessageDirection: null,
    awaitingUs: false,
    hasBounce: false,
    hasAutoResponderOnly: false,
    pendingDraftsCount: 0,
    stageSetManually: false,
    stageSetBy: null,
    createdBy: author,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await logActivity(ref, "created", author, { stage });
  const snap = await ref.get();
  return serializeOpportunity(ref.id, snap.data() ?? {});
}

export async function updateOpportunity(
  id: string,
  input: UpdateOpportunityInput,
  author: Author,
): Promise<Opportunity | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;

  const update: DocumentData = { updatedAt: FieldValue.serverTimestamp() };
  const fields: (keyof UpdateOpportunityInput)[] = [
    "clubName", "nameConfirmed", "nameSource", "nameHints", "country",
    "region", "city", "macroRegion", "locationConfidence",
    "website", "landingUrl", "contacts", "summary", "nextAction", "threadIds",
  ];
  for (const f of fields) if (f in input) update[f] = input[f] ?? null;
  if ("nextFollowupAt" in input) update.nextFollowupAt = toTimestamp(input.nextFollowupAt);

  await ref.update(update);
  await logActivity(ref, "update", author, { fields: Object.keys(update).filter((k) => k !== "updatedAt") });
  const after = await ref.get();
  return serializeOpportunity(id, after.data() ?? {});
}

/** Move an opportunity to another column. `manual` marks it as a human decision. */
export async function moveStage(
  id: string,
  to: Stage,
  reason: string | null,
  author: Author,
  opts: { manual?: boolean; type?: ActivityType } = {},
): Promise<Opportunity | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const from = (snap.data()?.stage ?? "new") as Stage;

  await ref.update({
    stage: to,
    stageSetManually: opts.manual ?? false,
    stageSetBy: author,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await logActivity(ref, opts.type ?? "stage_change", author, { from, to, reason: reason ?? null });
  const after = await ref.get();
  return serializeOpportunity(id, after.data() ?? {});
}

export type IncomingMessage = {
  gmailMessageId?: string | null;
  rfcMessageId?: string | null;
  threadId?: string | null;
  direction: MessageDirection;
  from?: string | null;
  to?: string[];
  cc?: string[];
  subject?: string | null;
  body?: string | null;
  snippet?: string | null;
  sentAt?: unknown;
  isBounce?: boolean;
  isAutoResponder?: boolean;
};

/** Upsert thread messages (by gmailMessageId) and recompute denormalized fields. */
export async function syncMessages(
  id: string,
  messages: IncomingMessage[],
  author: Author,
): Promise<OpportunityDetail | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;

  const col = ref.collection("messages");
  const existing = await col.get();
  const byGmailId = new Map<string, string>();
  for (const d of existing.docs) {
    const gid = d.data().gmailMessageId;
    if (gid) byGmailId.set(gid, d.id);
  }

  let added = 0;
  for (const m of messages) {
    const payload: DocumentData = {
      gmailMessageId: m.gmailMessageId ?? null,
      rfcMessageId: m.rfcMessageId ?? null,
      threadId: m.threadId ?? null,
      direction: m.direction === "in" ? "in" : "out",
      from: m.from ?? null,
      to: m.to ?? [],
      cc: m.cc ?? [],
      subject: m.subject ?? null,
      body: m.body ?? null,
      snippet: m.snippet ?? null,
      sentAt: toTimestamp(m.sentAt),
      isBounce: !!m.isBounce,
      isAutoResponder: !!m.isAutoResponder,
    };
    const existingId = m.gmailMessageId ? byGmailId.get(m.gmailMessageId) : undefined;
    if (existingId) await col.doc(existingId).set(payload, { merge: true });
    else {
      await col.add(payload);
      added += 1;
    }
  }

  await recompute(ref);
  await logActivity(ref, "sync", author, { received: messages.length, added });
  return getOpportunity(id);
}

export type CreateDraftInput = { subject?: string | null; body: string; inReplyToMessageId?: string | null };

export async function createDraft(id: string, input: CreateDraftInput, author: Author): Promise<Draft | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  if (!(await ref.get()).exists) return null;
  const draftRef = ref.collection("drafts").doc();
  await draftRef.set({
    subject: input.subject ?? null,
    body: input.body,
    inReplyToMessageId: input.inReplyToMessageId ?? null,
    status: "pending",
    authoredBy: author,
    sentBy: null,
    createdAt: FieldValue.serverTimestamp(),
    sentAt: null,
    sentMessageId: null,
  });
  await logActivity(ref, "draft_created", author, { draftId: draftRef.id });
  await recompute(ref);
  return serializeDraft(draftRef.id, (await draftRef.get()).data() ?? {});
}

export async function updateDraft(
  id: string,
  draftId: string,
  input: { subject?: string | null; body?: string },
  author: Author,
): Promise<Draft | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const draftRef = ref.collection("drafts").doc(draftId);
  const snap = await draftRef.get();
  if (!snap.exists) return null;
  if (snap.data()?.status !== "pending") throw new Error("Only pending drafts can be edited");
  const update: DocumentData = {};
  if ("subject" in input) update.subject = input.subject ?? null;
  if ("body" in input) update.body = input.body ?? "";
  await draftRef.update(update);
  await logActivity(ref, "update", author, { draftId, fields: Object.keys(update) });
  return serializeDraft(draftId, (await draftRef.get()).data() ?? {});
}

export async function discardDraft(id: string, draftId: string, author: Author): Promise<Draft | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const draftRef = ref.collection("drafts").doc(draftId);
  const snap = await draftRef.get();
  if (!snap.exists) return null;
  await draftRef.update({ status: "discarded" });
  await logActivity(ref, "draft_discarded", author, { draftId });
  await recompute(ref);
  return serializeDraft(draftId, (await draftRef.get()).data() ?? {});
}

/**
 * Send a pending draft as the mailbox (veronica@) through the Gmail API, append
 * the resulting outgoing message to the thread, and mark the draft sent. Sending
 * is always a human action from the admin; the bot can only draft.
 */
export async function sendDraft(id: string, draftId: string, author: Author): Promise<Draft | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const draftRef = ref.collection("drafts").doc(draftId);
  const snap = await draftRef.get();
  if (!snap.exists) return null;
  const draft = snap.data() ?? {};
  if (draft.status !== "pending") throw new Error("Only a pending draft can be sent");

  const detail = await getOpportunity(id);
  if (!detail) return null;

  // Send through Gmail first; if it fails the draft stays pending.
  const sent = await sendReply(detail, { subject: draft.subject ?? null, body: draft.body ?? "" });
  const when = Timestamp.now();

  await draftRef.update({ status: "sent", sentAt: when, sentMessageId: sent.id, sentBy: author });
  await ref.collection("messages").add({
    gmailMessageId: sent.id,
    rfcMessageId: null,
    threadId: sent.threadId,
    direction: "out",
    from: process.env.GMAIL_DELEGATED_USER ?? null,
    to: sent.to,
    cc: [],
    subject: draft.subject ?? null,
    body: draft.body ?? null,
    snippet: null,
    sentAt: when,
    isBounce: false,
    isAutoResponder: false,
  });
  await logActivity(ref, "draft_sent", author, { draftId, gmailMessageId: sent.id, to: sent.to });
  await recompute(ref);
  return serializeDraft(draftId, (await draftRef.get()).data() ?? {});
}

export async function addNote(id: string, text: string, author: Author): Promise<Activity | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  if (!(await ref.get()).exists) return null;
  const noteRef = await ref.collection("activity").add({
    type: "note",
    author,
    data: { text },
    at: FieldValue.serverTimestamp(),
  });
  await ref.update({ updatedAt: FieldValue.serverTimestamp() });
  return serializeActivity(noteRef.id, (await noteRef.get()).data() ?? {});
}

/** Set a per-contact flag (doNotContact / isCustomer) by email. */
export async function setContactFlag(
  id: string,
  email: string,
  flag: "doNotContact" | "isCustomer",
  value: boolean,
  author: Author,
): Promise<Opportunity | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const contacts = (Array.isArray(snap.data()?.contacts) ? snap.data()!.contacts : []) as Contact[];
  const target = email.toLowerCase();
  const next = contacts.map((c) => (c.email?.toLowerCase() === target ? { ...c, [flag]: value } : c));
  await ref.update({ contacts: next, updatedAt: FieldValue.serverTimestamp() });
  await logActivity(ref, "contact_flag", author, { email, flag, value });
  return serializeOpportunity(id, (await ref.get()).data() ?? {});
}

export async function getOpportunity(id: string): Promise<OpportunityDetail | null> {
  const ref = adminDb.collection(COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;

  const [msgs, drafts, activity] = await Promise.all([
    ref.collection("messages").get(),
    ref.collection("drafts").get(),
    ref.collection("activity").orderBy("at", "desc").get(),
  ]);

  const base = serializeOpportunity(id, snap.data() ?? {});
  const messages = msgs.docs
    .map((d) => serializeMessage(d.id, d.data()))
    .sort((a, b) => (a.sentAt?.seconds ?? 0) - (b.sentAt?.seconds ?? 0));
  const draftList = drafts.docs
    .map((d) => serializeDraft(d.id, d.data()))
    .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  const activityList = activity.docs.map((d) => serializeActivity(d.id, d.data()));

  return { ...base, messages, drafts: draftList, activity: activityList };
}

export async function listOpportunities(filters: OpportunityFilters = {}): Promise<Opportunity[]> {
  const snap = await adminDb.collection(COLLECTION).get();
  let rows = snap.docs.map((d) => serializeOpportunity(d.id, d.data()));

  if (filters.stage) rows = rows.filter((o) => o.stage === filters.stage);
  if (filters.awaiting) rows = rows.filter((o) => o.awaitingUs);
  if (filters.hasDraft) rows = rows.filter((o) => o.pendingDraftsCount > 0);
  if (filters.overdue) {
    const now = Date.now() / 1000;
    rows = rows.filter((o) => o.nextFollowupAt != null && o.nextFollowupAt.seconds <= now);
  }
  if (filters.minDaysSinceContact != null) {
    const min = filters.minDaysSinceContact;
    rows = rows.filter((o) => {
      const d = daysSinceContact(o);
      return d != null && d >= min;
    });
  }
  if (filters.q) {
    const q = filters.q.trim().toLowerCase();
    rows = rows.filter((o) => {
      const hay = [
        o.clubName ?? "",
        ...o.contacts.map((c) => `${c.name ?? ""} ${c.email}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  return rows.sort((a, b) => (b.lastMessageAt?.seconds ?? 0) - (a.lastMessageAt?.seconds ?? 0));
}
