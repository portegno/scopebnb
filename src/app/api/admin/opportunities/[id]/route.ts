import { NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@/lib/admin/auth";
import { applyOpportunityAction, type OpportunityAction } from "@/lib/prospecting/actions";
import { errorResponse } from "@/lib/prospecting/http";
import { getOpportunity } from "@/lib/prospecting/store";
import type { Author } from "@/lib/prospecting/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/opportunities/[id] — full opportunity for the detail sheet. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireAdmin(req);
    requirePermission(identity, "prospecting.view");
    const { id } = await params;
    const opportunity = await getOpportunity(id);
    if (!opportunity) return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    return NextResponse.json({ opportunity });
  } catch (e) {
    return errorResponse(e, "admin-opportunities");
  }
}

/**
 * PATCH /api/admin/opportunities/[id] — human actions: update, move-stage,
 * sale, close, note, contact-flag. Hand-moves are recorded as manual.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireAdmin(req);
    requirePermission(identity, "prospecting.manage");
    const { id } = await params;
    const author: Author = { kind: "human", email: identity.email };
    const body = (await req.json().catch(() => ({}))) as OpportunityAction;
    const result = await applyOpportunityAction(id, body, author);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e, "admin-opportunities");
  }
}
