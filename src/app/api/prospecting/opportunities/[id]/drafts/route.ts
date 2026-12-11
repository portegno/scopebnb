import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { errorResponse } from "@/lib/prospecting/http";
import { createDraft, getOpportunity, type CreateDraftInput } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOT = { kind: "bot" } as const;

/** POST /api/prospecting/opportunities/[id]/drafts — bot drafts a reply (status pending). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireBot(req);
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as CreateDraftInput;
    if (typeof body.body !== "string" || !body.body.trim()) {
      return NextResponse.json({ error: "Draft body is required" }, { status: 400 });
    }
    // Respect contact flags: the bot cannot draft to a do-not-contact ficha or a customer.
    const opp = await getOpportunity(id);
    if (!opp) return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    if (opp.contacts.some((c) => c.doNotContact || c.isCustomer)) {
      return NextResponse.json(
        { error: "Opportunity is marked do-not-contact or customer; the bot cannot draft to it" },
        { status: 409 },
      );
    }
    const draft = await createDraft(id, body, BOT);
    if (!draft) return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    return NextResponse.json({ draft }, { status: 201 });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
