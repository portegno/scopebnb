import "server-only";

import { NextResponse } from "next/server";
import { AdminError } from "@/lib/admin/auth";
import { ActionError } from "./actions";
import { BotError } from "./botAuth";
import { GmailError } from "./gmail";
import { isStage } from "./stages";
import type { OpportunityFilters } from "./types";

/** Read list filters from the request's query string (shared by bot + admin). */
export function parseFilters(req: Request): OpportunityFilters {
  const p = new URL(req.url).searchParams;
  const filters: OpportunityFilters = {};
  const stage = p.get("stage");
  if (stage && isStage(stage)) filters.stage = stage;
  if (p.get("awaiting") === "true") filters.awaiting = true;
  if (p.get("overdue") === "true") filters.overdue = true;
  if (p.get("hasDraft") === "true") filters.hasDraft = true;
  if (p.get("bounced") === "true") filters.bounced = true;
  const minDays = p.get("minDaysSinceContact");
  if (minDays != null && !Number.isNaN(Number(minDays))) filters.minDaysSinceContact = Number(minDays);
  const q = p.get("q");
  if (q) filters.q = q;
  return filters;
}

/** Map any thrown error from a prospecting route to a JSON response. */
export function errorResponse(e: unknown, tag: string): NextResponse {
  if (e instanceof ActionError || e instanceof BotError || e instanceof AdminError || e instanceof GmailError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  // Store-layer guards (e.g. editing a non-pending draft) -> 422.
  if (e instanceof Error && /^Only /.test(e.message)) {
    return NextResponse.json({ error: e.message }, { status: 422 });
  }
  console.error(`[${tag}] route error:`, e);
  return NextResponse.json({ error: "Internal error" }, { status: 500 });
}
