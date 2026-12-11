import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { errorResponse } from "@/lib/prospecting/http";
import { findDuplicates, type DuplicateQuery } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/prospecting/opportunities/check-duplicates — given lists of emails,
 * domains and club names, return which already exist (any stage, including
 * rejected/bounced/customers) so the bot can use them as an exclusion list.
 */
export async function POST(req: Request) {
  try {
    requireBot(req);
    const body = (await req.json().catch(() => ({}))) as DuplicateQuery;
    const result = await findDuplicates({
      emails: Array.isArray(body.emails) ? body.emails : [],
      domains: Array.isArray(body.domains) ? body.domains : [],
      clubNames: Array.isArray(body.clubNames) ? body.clubNames : [],
    });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
