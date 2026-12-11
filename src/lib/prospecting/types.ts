/**
 * Prospecting ("Oportunidades") shared types — client-safe (no firebase-admin
 * import), so they can be used by both the API route handlers and the admin UI.
 *
 * Timestamps are serialized to `{ seconds }` on the way out of the API (same
 * convention as src/app/api/admin/orders/[id]/route.ts), so the client never
 * sees a raw Firestore Timestamp.
 */

/** Who made a change — the GROK bot, a signed-in admin (by email), or the system (Gmail sync). */
export type Author = { kind: "bot" } | { kind: "human"; email: string } | { kind: "system" };

/** Serialized timestamp as sent to the client. */
export type Secs = { seconds: number } | null;

/** The five Kanban columns, in order. */
export const STAGES = ["new", "no_chance", "cold", "likely", "won"] as const;
export type Stage = (typeof STAGES)[number];

export type Contact = {
  name?: string | null;
  email: string;
  role?: string | null;
  /** The bot must not send follow-ups to this person. */
  doNotContact?: boolean;
  /** Already a paying customer (e.g. Steven Bodine @ Aldrich). */
  isCustomer?: boolean;
};

export type MessageDirection = "in" | "out";

/** One email in the thread, as pushed by the bot (owner of Gmail). */
export type Message = {
  id: string;
  gmailMessageId: string | null;
  /** The RFC822 Message-ID header (with angle brackets), used for In-Reply-To. */
  rfcMessageId: string | null;
  threadId: string | null;
  direction: MessageDirection;
  from: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  /** Full body when available; may be only a snippet on initial CSV import. */
  body: string | null;
  snippet: string | null;
  sentAt: Secs;
  isBounce: boolean;
  isAutoResponder: boolean;
};

export type DraftStatus = "pending" | "sent" | "discarded";

/** A reply the bot (or an admin) drafted; only a human sends it, from the admin. */
export type Draft = {
  id: string;
  subject: string | null;
  body: string;
  inReplyToMessageId: string | null;
  status: DraftStatus;
  authoredBy: Author;
  sentBy: Author | null;
  createdAt: Secs;
  sentAt: Secs;
  sentMessageId: string | null;
};

export type ActivityType =
  | "created"
  | "note"
  | "stage_change"
  | "draft_created"
  | "draft_discarded"
  | "draft_sent"
  | "sale"
  | "closed"
  | "sync"
  | "contact_flag"
  | "update";

/** One entry in the opportunity timeline (internal notes + column history live here). */
export type Activity = {
  id: string;
  type: ActivityType;
  at: Secs;
  author: Author;
  /** Free-form per-type payload: note text, {from,to,reason} for stage_change, etc. */
  data: Record<string, unknown>;
};

/** Opportunity summary — what the list / Kanban board needs. */
export type Opportunity = {
  id: string;
  stage: Stage;
  clubName: string | null;
  nameConfirmed: boolean;
  nameSource: string | null;
  nameHints: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  /** Macro region for grouping/reporting: "USA" | "Europa" | "Otro" (free-form). */
  macroRegion: string | null;
  /** How sure the location is: "confirmado" | "probable" (free-form). */
  locationConfidence: string | null;
  website: string | null;
  landingUrl: string | null;
  contacts: Contact[];
  summary: string | null;
  nextAction: string | null;
  nextFollowupAt: Secs;
  threadIds: string[];
  // Denormalized, recomputed whenever messages/drafts change.
  emailsSent: number;
  emailsReceived: number;
  lastMessageAt: Secs;
  lastMessageDirection: MessageDirection | null;
  awaitingUs: boolean;
  hasBounce: boolean;
  hasAutoResponderOnly: boolean;
  pendingDraftsCount: number;
  // Manual-override control (section 6): the rule engine suggests but never
  // overwrites a stage a human set by hand without flagging it.
  stageSetManually: boolean;
  stageSetBy: Author | null;
  createdAt: Secs;
  updatedAt: Secs;
  createdBy: Author | null;
};

/** Full opportunity with its thread, drafts and timeline. */
export type OpportunityDetail = Opportunity & {
  messages: Message[];
  drafts: Draft[];
  activity: Activity[];
};

/** Filters accepted by the list endpoints (bot + admin share these). */
export type OpportunityFilters = {
  stage?: Stage;
  /** Only opportunities where the last message is theirs and we haven't replied. */
  awaiting?: boolean;
  /** Only opportunities whose next follow-up date is due (<= now). */
  overdue?: boolean;
  /** Only opportunities with at least one pending (unsent) draft. */
  hasDraft?: boolean;
  /** Only opportunities whose thread has at least one bounced message. */
  bounced?: boolean;
  /** Only opportunities with at least this many days since the last contact. */
  minDaysSinceContact?: number;
  /** Free-text search over club name, people and emails. */
  q?: string;
};
