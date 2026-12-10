import "server-only";

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

/**
 * Authentication for the prospecting bot (GROK agent). The bot has no Firebase
 * identity; it presents a static bearer token (`PROSPECTING_BOT_TOKEN`) instead.
 * This is a separate path from the human admin auth in src/lib/admin/auth.ts.
 */

export class BotError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Constant-time compare that tolerates different lengths without throwing. */
function tokensMatch(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Verify the bot's bearer token. Throws BotError on failure. */
export function requireBot(req: Request): void {
  const expected = process.env.PROSPECTING_BOT_TOKEN ?? "";
  if (!expected) throw new BotError(503, "Bot access is not configured");

  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !tokensMatch(token, expected)) throw new BotError(401, "Invalid bot token");
}

/**
 * Wrap a bot route handler: verify the token, then run the handler, mapping
 * errors to JSON responses (same shape as the admin's withAdmin).
 */
export function withBot(handler: (req: Request, ctx: { params?: unknown }) => Promise<NextResponse>) {
  return async (req: Request, ctx: { params?: unknown }): Promise<NextResponse> => {
    try {
      requireBot(req);
      return await handler(req, ctx);
    } catch (e) {
      if (e instanceof BotError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      console.error("[prospecting-bot] route error:", e);
      return NextResponse.json({ error: "Internal error" }, { status: 500 });
    }
  };
}
