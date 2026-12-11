import { NextResponse } from "next/server";
import { requireBot } from "@/lib/prospecting/botAuth";
import { errorResponse } from "@/lib/prospecting/http";
import { sendCampaignMessage } from "@/lib/prospecting/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOT = { kind: "bot" } as const;

/** Kill-switch: autonomous bot sending is OFF unless explicitly enabled. */
const sendEnabled = () => /^(true|1|yes|on)$/i.test(process.env.PROSPECTING_BOT_SEND_ENABLED ?? "");

/**
 * POST /api/prospecting/opportunities/[id]/send — the bot sends a predefined
 * campaign message (first contact / bump) autonomously, as the mailbox.
 *
 * Refused by the server when the club has already replied (409) — those
 * follow-up replies must be authorized by a human via a draft. Also refused for
 * do-not-contact/customer fichas (409), bounced fichas (422), and when the
 * global kill-switch PROSPECTING_BOT_SEND_ENABLED is off (503).
 *
 * Body: { subject, body, dedupeKey? }. Pass a stable dedupeKey per campaign step
 * so a retry never double-sends.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireBot(req);
    if (!sendEnabled()) {
      return NextResponse.json(
        { error: "Autonomous bot send is disabled. Set PROSPECTING_BOT_SEND_ENABLED to enable it." },
        { status: 503 },
      );
    }
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as {
      subject?: string;
      body?: string;
      dedupeKey?: string | null;
    };
    if (typeof body.subject !== "string" || !body.subject.trim()) {
      return NextResponse.json({ error: "subject is required" }, { status: 400 });
    }
    if (typeof body.body !== "string" || !body.body.trim()) {
      return NextResponse.json({ error: "body is required" }, { status: 400 });
    }
    const result = await sendCampaignMessage(
      id,
      { subject: body.subject, body: body.body, dedupeKey: body.dedupeKey ?? null },
      BOT,
    );
    if (!result.opportunity && !result.alreadySent) {
      return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e, "prospecting-bot");
  }
}
