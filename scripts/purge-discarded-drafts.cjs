/* eslint-disable */
/**
 * Hard-delete every draft already marked status "discarded".
 *
 * discardDraft now deletes the doc outright, but older discards were soft
 * (status: "discarded") and still render as a "DISCARDED" card in the thread.
 * This removes them. Idempotent.
 *
 *   node scripts/purge-discarded-drafts.cjs            # DRY RUN (no writes)
 *   node scripts/purge-discarded-drafts.cjs --commit   # deletes them
 */
const admin = require("firebase-admin");

const COMMIT = process.argv.includes("--commit");
const key = require("../serviceAccountKey.json");

admin.initializeApp({ credential: admin.credential.cert(key) });
const db = admin.firestore();

(async () => {
  const opps = await db.collection("opportunities").get();
  const targets = [];
  for (const opp of opps.docs) {
    const drafts = await opp.ref.collection("drafts").where("status", "==", "discarded").get();
    for (const d of drafts.docs) targets.push({ ref: d.ref, opp: opp.id, draft: d.id });
  }

  console.log(`Opportunities scanned: ${opps.size}`);
  console.log(`Discarded drafts to purge: ${targets.length}`);

  if (!COMMIT) {
    console.log("\nDRY RUN — nothing deleted. Re-run with --commit.");
    process.exit(0);
  }

  let n = 0;
  for (const t of targets) {
    await t.ref.delete();
    n += 1;
  }
  console.log(`\nDONE. Deleted: ${n}`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
