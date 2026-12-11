import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { errorResponse } from "@/lib/prospecting/http";
import { bulkCreateOpportunities, type CreateOpportunityInput } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOT = { kind: "bot" } as const;
const MAX_BULK = 200;

/**
 * POST /api/prospecting/opportunities/bulk — create many opportunities at once
 * (default stage "new" = "Nuevos sin enviar"). Duplicates are skipped by default
 * (set skipDuplicates:false to force), matched by exact email, custom domain or
 * club name against existing fichas and earlier items in the same batch.
 */
export async function POST(req: Request) {
  try {
    requireBot(req);
    const body = (await req.json().catch(() => ({}))) as {
      opportunities?: CreateOpportunityInput[];
      skipDuplicates?: boolean;
    };
    const inputs = Array.isArray(body.opportunities) ? body.opportunities : [];
    if (inputs.length === 0) {
      return NextResponse.json({ error: "Provide a non-empty 'opportunities' array" }, { status: 400 });
    }
    if (inputs.length > MAX_BULK) {
      return NextResponse.json({ error: `Max ${MAX_BULK} opportunities per bulk call` }, { status: 400 });
    }
    const result = await bulkCreateOpportunities(inputs, { skipDuplicates: body.skipDuplicates }, BOT);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
