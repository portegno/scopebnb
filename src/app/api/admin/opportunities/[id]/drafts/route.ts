import { NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@/lib/admin/auth";
import { errorResponse } from "@/lib/prospecting/http";
import { createDraft, type CreateDraftInput } from "@/lib/prospecting/store";
import type { Author } from "@/lib/prospecting/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/admin/opportunities/[id]/drafts — Gabriel drafts a reply (status pending). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireAdmin(req);
    requirePermission(identity, "prospecting.manage");
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as CreateDraftInput;
    if (typeof body.body !== "string" || !body.body.trim()) {
      return NextResponse.json({ error: "Draft body is required" }, { status: 400 });
    }
    const author: Author = { kind: "human", email: identity.email };
    const draft = await createDraft(id, body, author);
    if (!draft) return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    return NextResponse.json({ draft }, { status: 201 });
  } catch (e) {
    return errorResponse(e, "admin-opportunities");
  }
}
