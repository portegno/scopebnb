/* eslint-disable */
/**
 * Discard now-redundant bot drafts after autonomous sending.
 *
 * When the bot switched to POST /send, it sends a fresh message and leaves the
 * earlier "pending" first-contact draft untouched — so a sent ficha ends up with
 * both the sent mail AND a stale duplicate draft. This discards those: pending
 * drafts authored by the bot, on fichas that already have an outbound message
 * (emailsSent > 0) and no human reply yet (emailsReceived === 0). It never
 * touches human drafts, reply drafts (club replied), or not-yet-sent drafts.
 * Idempotent.
 *
 *   node scripts/discard-sent-drafts.cjs            # DRY RUN (no writes)
 *   node scripts/discard-sent-drafts.cjs --commit   # discards them
 */
const admin = require("firebase-admin");

const COMMIT = process.argv.includes("--commit");
const key = require("../serviceAccountKey.json");

admin.initializeApp({ credential: admin.credential.cert(key) });
const db = admin.firestore();

const SYSTEM = { kind: "system" };

(async () => {
  const snap = await db.collection("opportunities").get();
  const hits = []; // { ref, oppId, clubName, draftId }

  for (const doc of snap.docs) {
    const d = doc.data();
    const emailsSent = d.emailsSent || 0;
    const emailsReceived = d.emailsReceived || 0;
    if (emailsSent <= 0 || emailsReceived > 0) continue;

    const drafts = await doc.ref.collection("drafts").where("status", "==", "pending").get();
    for (const dr of drafts.docs) {
      const au = dr.data().authoredBy;
      if (au && au.kind === "bot") {
        hits.push({ ref: dr.ref, oppRef: doc.ref, oppId: doc.id, clubName: d.clubName || "(unnamed)", draftId: dr.id });
      }
    }
  }

  console.log(`Opportunities scanned: ${snap.size}`);
  console.log(`Redundant bot drafts (sent, no reply): ${hits.length}`);
  const byOpp = new Set(hits.map((h) => h.oppId));
  console.log(`Across ${byOpp.size} fichas`);
  for (const h of hits.slice(0, 50)) console.log(`  ${h.clubName}  [opp ${h.oppId} / draft ${h.draftId}]`);
  if (hits.length > 50) console.log(`  ... and ${hits.length - 50} more`);

  if (!COMMIT) {
    console.log("\nDRY RUN — nothing written. Re-run with --commit.");
    process.exit(0);
  }

  let discarded = 0;
  const touchedOpps = new Map(); // oppId -> oppRef
  for (const h of hits) {
    await h.ref.update({ status: "discarded" });
    await h.oppRef.collection("activity").add({
      type: "draft_discarded",
      author: SYSTEM,
      data: { draftId: h.draftId, reason: "redundant after autonomous send" },
      at: admin.firestore.FieldValue.serverTimestamp(),
    });
    touchedOpps.set(h.oppId, h.oppRef);
    discarded += 1;
  }

  // Recompute pendingDraftsCount on each touched ficha.
  for (const [, oppRef] of touchedOpps) {
    const pend = await oppRef.collection("drafts").where("status", "==", "pending").get();
    await oppRef.update({ pendingDraftsCount: pend.size, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  }

  console.log(`\nDONE. Drafts discarded: ${discarded} across ${touchedOpps.size} fichas.`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
