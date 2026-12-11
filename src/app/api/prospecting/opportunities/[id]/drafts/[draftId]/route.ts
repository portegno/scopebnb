import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { errorResponse } from "@/lib/prospecting/http";
import { discardDraft, updateDraft } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOT = { kind: "bot" } as const;

/**
 * PATCH /api/prospecting/opportunities/[id]/drafts/[draftId] — the bot edits a
 * pending draft it wrote. The bot can never send: sending is a human action from
 * the admin (POST /api/admin/.../drafts/[draftId]/send).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  try {
    requireBot(req);
    const { id, draftId } = await params;
    const body = (await req.json().catch(() => ({}))) as { subject?: string | null; body?: string };
    const draft = await updateDraft(id, draftId, body, BOT);
    if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    return NextResponse.json({ draft });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}

/**
 * DELETE /api/prospecting/opportunities/[id]/drafts/[draftId] — discard a draft
 * (soft: status -> "discarded"). Lets the bot clean up a draft it no longer
 * needs, e.g. a first-contact draft superseded by an autonomous send.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  try {
    requireBot(req);
    const { id, draftId } = await params;
    const draft = await discardDraft(id, draftId, BOT);
    if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    return NextResponse.json({ draft });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
