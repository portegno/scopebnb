import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { applyOpportunityAction, type OpportunityAction } from "@/lib/prospecting/actions";
import { errorResponse } from "@/lib/prospecting/http";
import { getOpportunity } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOT = { kind: "bot" } as const;

/** GET /api/prospecting/opportunities/[id] — full opportunity (bot). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireBot(req);
    const { id } = await params;
    const opportunity = await getOpportunity(id);
    if (!opportunity) return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    return NextResponse.json({ opportunity });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}

/**
 * PATCH /api/prospecting/opportunities/[id] — bot actions: update fields,
 * move-stage, note, contact-flag. (Approving/sending drafts is not available
 * to the bot.)
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireBot(req);
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as OpportunityAction;
    const result = await applyOpportunityAction(id, body, BOT);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
