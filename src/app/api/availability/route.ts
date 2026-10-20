import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { listBlocks } from "@/lib/admin/blocks";
import { ymdSpan } from "@/lib/dates";
import { HOLD_MS, REQUEST_HOLD_MS } from "@/lib/bookings/hold";
import { paypalConfigured } from "@/lib/paypal/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/availability — public list of unavailable nights (YYYY-MM-DD):
 * non-cancelled bookings + admin-blocked nights. Dates only, no customer data.
 * Feeds the public booking calendar so it reflects real + simulated occupancy.
 */
export async function GET() {
  const [bookingsSnap, blocks] = await Promise.all([adminDb.collection("bookings").get(), listBlocks()]);

  // How long an unpaid "requested" booking keeps blocking the calendar. With
  // online payment on, it's a mid-checkout seat hold (HOLD_MS, 10 min); with
  // payment off, every booking is a request the admin confirms out of band, so
  // hold it far longer (REQUEST_HOLD_MS, 24h) rather than reopening the night
  // after 10 minutes. Paid/confirmed bookings always hold their nights.
  const holdMs = paypalConfigured() ? HOLD_MS : REQUEST_HOLD_MS;
  const now = Date.now();

  const dates = new Set<string>();
  bookingsSnap.forEach((doc) => {
    const d = doc.data();
    if (typeof d.date !== "string" || d.status === "cancelled" || d.isTest) return; // fake orders never block real nights

    const settled = !!d.payment || d.status !== "requested";
    const createdMs = typeof d.createdAt?.toMillis === "function" ? d.createdAt.toMillis() : 0;
    const withinHold = createdMs > 0 && now - createdMs < holdMs;
    if (!settled && !withinHold) return; // abandoned unpaid request past its hold: free the nights

    // Multi-night stays (e.g. the 7-night remote week) block every night in
    // their span, not just the start date.
    const nights = typeof d.nights === "number" && d.nights > 0 ? d.nights : 1;
    for (const day of ymdSpan(d.date, nights)) dates.add(day);
  });
  for (const b of blocks) dates.add(b.date);

  return NextResponse.json({ unavailable: Array.from(dates) });
}
