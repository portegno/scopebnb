import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { errorResponse, parseFilters } from "@/lib/prospecting/http";
import { createOpportunity, listOpportunities, type CreateOpportunityInput } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOT = { kind: "bot" } as const;

/** GET /api/prospecting/opportunities — list with filters + pagination (bot). */
export async function GET(req: Request) {
  try {
    requireBot(req);
    const all = await listOpportunities(parseFilters(req));
    const p = new URL(req.url).searchParams;
    const offset = Math.max(0, Math.trunc(Number(p.get("offset")) || 0));
    const limitRaw = Number(p.get("limit"));
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.trunc(limitRaw) : null;
    const opportunities = limit != null ? all.slice(offset, offset + limit) : all.slice(offset);
    return NextResponse.json({ opportunities, total: all.length, offset, limit });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}

/** POST /api/prospecting/opportunities — create an opportunity (bot). */
export async function POST(req: Request) {
  try {
    requireBot(req);
    const body = (await req.json().catch(() => ({}))) as CreateOpportunityInput;
    const opportunity = await createOpportunity(body, BOT);
    return NextResponse.json({ opportunity }, { status: 201 });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
