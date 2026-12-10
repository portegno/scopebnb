import { NextResponse } from "next/server";
import { withAdmin } from "@/lib/admin/auth";
import { errorResponse } from "@/lib/prospecting/http";
import { getLastSyncAt, runSync } from "@/lib/prospecting/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/prospecting/sync — the last sync time (for the board header). */
export const GET = withAdmin(async () => {
  const lastSyncAt = await getLastSyncAt();
  return NextResponse.json({ lastSyncAt });
}, "prospecting.view");

/** POST /api/admin/prospecting/sync — "Buscar mails nuevos": pull new Gmail now. */
export const POST = withAdmin(async () => {
  try {
    const result = await runSync();
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e, "admin-prospecting-sync");
  }
}, "prospecting.manage");
