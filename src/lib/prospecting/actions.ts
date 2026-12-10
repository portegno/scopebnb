import "server-only";

import { isStage, type Stage } from "./stages";
import {
  addNote,
  moveStage,
  setContactFlag,
  updateOpportunity,
  type UpdateOpportunityInput,
} from "./store";
import type { Author } from "./types";

/**
 * Shared opportunity-mutation handler used by both the bot API and the admin
 * API, so the two clients behave identically and every change is attributed to
 * an `Author`. The only differences live in the route wrappers: the admin
 * checks a Firebase permission first and marks hand-moves as manual; the bot is
 * gated by its token.
 */

export class ActionError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type OpportunityAction =
  | { action: "update"; patch?: UpdateOpportunityInput }
  | { action: "move-stage"; to?: unknown; reason?: string; manual?: boolean }
  | { action: "sale" }
  | { action: "close" }
  | { action: "note"; text?: unknown }
  | { action: "contact-flag"; email?: unknown; flag?: unknown; value?: unknown };

/** Apply one action to an opportunity. Throws ActionError (mapped to HTTP by the route). */
export async function applyOpportunityAction(id: string, body: OpportunityAction, author: Author) {
  switch (body.action) {
    case "update": {
      const opp = await updateOpportunity(id, body.patch ?? {}, author);
      if (!opp) throw new ActionError(404, "Opportunity not found");
      return { opportunity: opp };
    }
    case "move-stage": {
      if (!isStage(body.to)) throw new ActionError(400, "Invalid stage");
      const manual = body.manual ?? author.kind === "human";
      const opp = await moveStage(id, body.to as Stage, body.reason ?? null, author, { manual });
      if (!opp) throw new ActionError(404, "Opportunity not found");
      return { opportunity: opp };
    }
    case "sale": {
      const opp = await moveStage(id, "won", null, author, { manual: author.kind === "human", type: "sale" });
      if (!opp) throw new ActionError(404, "Opportunity not found");
      return { opportunity: opp };
    }
    case "close": {
      const opp = await moveStage(id, "no_chance", null, author, {
        manual: author.kind === "human",
        type: "closed",
      });
      if (!opp) throw new ActionError(404, "Opportunity not found");
      return { opportunity: opp };
    }
    case "note": {
      if (typeof body.text !== "string" || !body.text.trim()) throw new ActionError(400, "Note text is required");
      const activity = await addNote(id, body.text.trim(), author);
      if (!activity) throw new ActionError(404, "Opportunity not found");
      return { activity };
    }
    case "contact-flag": {
      const { email, flag, value } = body;
      if (typeof email !== "string" || !email) throw new ActionError(400, "email is required");
      if (flag !== "doNotContact" && flag !== "isCustomer") throw new ActionError(400, "Invalid flag");
      const opp = await setContactFlag(id, email, flag, value === true, author);
      if (!opp) throw new ActionError(404, "Opportunity not found");
      return { opportunity: opp };
    }
    default:
      throw new ActionError(400, "Unknown action");
  }
}
