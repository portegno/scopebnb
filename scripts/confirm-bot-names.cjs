/* eslint-disable */
/**
 * Mark bot-created fichas with a club name as name-confirmed.
 *
 * The "?" / "name not verified" flag was meant for the CSV import's uncertain
 * names, but the bot never set nameConfirmed, so every bot ficha showed it.
 * createOpportunity now defaults a named ficha to confirmed; this backfills the
 * ones already created by the bot. Idempotent.
 *
 *   node scripts/confirm-bot-names.cjs            # DRY RUN (no writes)
 *   node scripts/confirm-bot-names.cjs --commit   # sets nameConfirmed = true
 */
const admin = require("firebase-admin");

const COMMIT = process.argv.includes("--commit");
const key = require("../serviceAccountKey.json");

admin.initializeApp({ credential: admin.credential.cert(key) });
const db = admin.firestore();

(async () => {
  const snap = await db.collection("opportunities").get();
  const targets = [];
  for (const doc of snap.docs) {
    const d = doc.data();
    const createdByBot = d.createdBy && d.createdBy.kind === "bot";
    const hasName = typeof d.clubName === "string" && d.clubName.trim().length > 0;
    if (createdByBot && hasName && !d.nameConfirmed) {
      targets.push({ ref: doc.ref, id: doc.id, clubName: d.clubName });
    }
  }

  console.log(`Opportunities scanned: ${snap.size}`);
  console.log(`Bot-created, named, not yet confirmed: ${targets.length}`);
  for (const t of targets.slice(0, 50)) console.log(`  ${t.clubName}  [${t.id}]`);
  if (targets.length > 50) console.log(`  ... and ${targets.length - 50} more`);

  if (!COMMIT) {
    console.log("\nDRY RUN — nothing written. Re-run with --commit.");
    process.exit(0);
  }

  let n = 0;
  for (const t of targets) {
    await t.ref.update({ nameConfirmed: true, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    n += 1;
  }
  console.log(`\nDONE. Marked name-confirmed: ${n}`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
