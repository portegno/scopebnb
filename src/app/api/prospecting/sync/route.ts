import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/prospecting/http";
import { runSync } from "@/lib/prospecting/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/prospecting/sync — periodic Gmail sync trigger for a scheduler
 * (e.g. Cloud Scheduler). Authenticated with the shared PROSPECTING_SYNC_SECRET
 * (header `x-sync-secret` or JSON body `{ secret }`), never a user credential —
 * same pattern as /api/sessions/ingest.
 */
export async function POST(req: Request) {
  const secret = process.env.PROSPECTING_SYNC_SECRET;
  if (!secret) return NextResponse.json({ error: "Sync is not configured" }, { status: 503 });

  const headerSecret = req.headers.get("x-sync-secret");
  const body = (await req.json().catch(() => ({}))) as { secret?: string };
  if (headerSecret !== secret && body.secret !== secret) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await runSync();
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e, "prospecting-sync");
  }
}
