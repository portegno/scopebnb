/* eslint-disable */
/**
 * Archive bounced prospecting opportunities into "No chance".
 *
 * A bounce means the address is dead. Any ficha that has a bounced message and
 * no human reply (and whose stage a human hasn't pinned by hand) is moved to
 * `no_chance`, where the board archives it. Won is never demoted. This is the
 * one-time backfill for existing fichas; new bounces are auto-closed by
 * store.syncMessages going forward. Idempotent.
 *
 *   node scripts/archive-bounced.cjs            # DRY RUN (no writes)
 *   node scripts/archive-bounced.cjs --commit   # moves them to No chance
 */
const admin = require("firebase-admin");

const COMMIT = process.argv.includes("--commit");
const key = require("../serviceAccountKey.json");

admin.initializeApp({ credential: admin.credential.cert(key) });
const db = admin.firestore();

const SYSTEM = { kind: "system" };

(async () => {
  const snap = await db.collection("opportunities").get();
  const targets = [];
  for (const doc of snap.docs) {
    const d = doc.data();
    const stage = d.stage;
    const hasBounce = !!d.hasBounce;
    const emailsReceived = d.emailsReceived || 0;
    const manual = !!d.stageSetManually;
    if (!hasBounce || emailsReceived > 0 || manual) continue;
    if (stage === "no_chance" || stage === "won") continue;
    targets.push({ id: doc.id, clubName: d.clubName || "(unnamed)", from: stage });
  }

  console.log(`Opportunities scanned: ${snap.size}`);
  console.log(`Bounced + no reply + not pinned + not already No chance/Won: ${targets.length}`);
  for (const t of targets) console.log(`  ${t.from.padEnd(10)} -> no_chance   ${t.clubName}  [${t.id}]`);

  if (!COMMIT) {
    console.log("\nDRY RUN — nothing written. Re-run with --commit.");
    process.exit(0);
  }

  let moved = 0;
  for (const t of targets) {
    const ref = db.collection("opportunities").doc(t.id);
    await ref.update({ stage: "no_chance", stageSetBy: SYSTEM });
    await ref.collection("activity").add({
      type: "stage_change",
      author: SYSTEM,
      data: { from: t.from, to: "no_chance", reason: "bounced — no human reply", auto: true },
      at: admin.firestore.FieldValue.serverTimestamp(),
    });
    moved += 1;
  }
  console.log(`\nDONE. Moved to No chance: ${moved}`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
