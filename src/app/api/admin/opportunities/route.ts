import { NextResponse } from "next/server";
import { withAdmin } from "@/lib/admin/auth";
import { parseFilters } from "@/lib/prospecting/http";
import { listOpportunities } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/opportunities — list for the Kanban / list view. Requires prospecting.view. */
export const GET = withAdmin(async (req) => {
  const opportunities = await listOpportunities(parseFilters(req));
  return NextResponse.json({ opportunities });
}, "prospecting.view");
