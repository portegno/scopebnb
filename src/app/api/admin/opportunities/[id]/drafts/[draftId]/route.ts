import { NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@/lib/admin/auth";
import { errorResponse } from "@/lib/prospecting/http";
import { discardDraft, sendDraft, updateDraft } from "@/lib/prospecting/store";
import type { Author } from "@/lib/prospecting/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PATCH /api/admin/opportunities/[id]/drafts/[draftId] — edit a pending draft before sending. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  try {
    const identity = await requireAdmin(req);
    requirePermission(identity, "prospecting.manage");
    const { id, draftId } = await params;
    const author: Author = { kind: "human", email: identity.email };
    const body = (await req.json().catch(() => ({}))) as { subject?: string | null; body?: string };
    const draft = await updateDraft(id, draftId, body, author);
    if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    return NextResponse.json({ draft });
  } catch (e) {
    return errorResponse(e, "admin-opportunities");
  }
}

/**
 * POST /api/admin/opportunities/[id]/drafts/[draftId] — { action: "send" | "discard" }.
 * "send" sends the draft through Gmail as the mailbox (veronica@) and appends the
 * message to the thread. Sending is always a human action from the admin.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  try {
    const identity = await requireAdmin(req);
    requirePermission(identity, "prospecting.manage");
    const { id, draftId } = await params;
    const author: Author = { kind: "human", email: identity.email };
    const body = (await req.json().catch(() => ({}))) as { action?: string };

    const draft =
      body.action === "send"
        ? await sendDraft(id, draftId, author)
        : body.action === "discard"
          ? await discardDraft(id, draftId, author)
          : undefined;

    if (draft === undefined) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    if (draft === null) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    return NextResponse.json({ draft });
  } catch (e) {
    return errorResponse(e, "admin-opportunities");
  }
}
