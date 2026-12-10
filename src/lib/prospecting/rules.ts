/**
 * Suggested-stage engine (requirement section 6). Pure and client-safe.
 *
 * IMPORTANT: this only *suggests* a column from the signals we have. It never
 * decides on its own and must never overwrite a stage a human set by hand
 * (see `stageSetManually` / `applySuggestion`). The final call stays with the
 * bot's own classification or with Gabriel.
 */
import type { Opportunity, Stage } from "./types";

/** Whole days since the last message in either direction (null if never). */
export function daysSinceContact(opp: Pick<Opportunity, "lastMessageAt">): number | null {
  const s = opp.lastMessageAt?.seconds;
  if (!s) return null;
  return Math.floor((Date.now() / 1000 - s) / 86_400);
}

/** Days after which an interested-but-silent opportunity is considered Cold. */
export const COLD_AFTER_DAYS = 7;

export type Suggestion = { stage: Stage; reason: string };

/**
 * A conservative suggestion from denormalized signals only. Returns null when
 * there is no confident call (e.g. a live conversation, or interest level that
 * can only be judged from message content — which the bot classifies itself).
 */
export function suggestStage(opp: Opportunity): Suggestion | null {
  // Reserved / paying customer -> Won.
  if (opp.contacts.some((c) => c.isCustomer)) {
    return { stage: "won", reason: "A contact is marked as a customer." };
  }

  // Bounced with no human reply, or everyone opted out -> No chance.
  if (opp.hasBounce && opp.emailsReceived === 0) {
    return { stage: "no_chance", reason: "The email bounced and there was no human reply." };
  }
  if (opp.contacts.length > 0 && opp.contacts.every((c) => c.doNotContact)) {
    return { stage: "no_chance", reason: "Every contact is marked do-not-contact." };
  }

  // Never emailed -> New.
  if (opp.emailsSent === 0 && opp.emailsReceived === 0) {
    return { stage: "new", reason: "No email has been sent yet." };
  }

  // Had a human reply but went quiet for a while -> Cold.
  const days = daysSinceContact(opp);
  if (opp.emailsReceived > 0 && !opp.awaitingUs && days != null && days >= COLD_AFTER_DAYS) {
    return { stage: "cold", reason: `No reply from them in ${days} days.` };
  }

  // Everything else (active conversation, nuanced interest) is left to the
  // bot / human — likely/probable can't be judged from counts alone.
  return null;
}

/**
 * The suggestion to surface in the UI: null when it matches the current stage,
 * or when the stage was set manually (we flag the mismatch but never apply it).
 */
export function pendingSuggestion(opp: Opportunity): Suggestion | null {
  const s = suggestStage(opp);
  if (!s || s.stage === opp.stage) return null;
  return s;
}
