/* eslint-disable */
/**
 * Backfill full message bodies for imported prospecting opportunities.
 *
 * The CSV import only carried Gmail's short excerpt (snippet), so thread
 * messages show truncated text. This fetches each opportunity's threads from
 * Gmail (format=full, via the domain-wide-delegated service account) and fills
 * the `body` (and rfcMessageId) on the matching message docs. Idempotent.
 *
 * Needs the Gmail domain-wide delegation to be live (same as the live sync).
 *
 *   node scripts/backfill-gmail-bodies.cjs            # DRY RUN (no writes)
 *   node scripts/backfill-gmail-bodies.cjs --commit   # writes bodies to Firestore
 */
const admin = require("firebase-admin");
const { JWT } = require("google-auth-library");

const COMMIT = process.argv.includes("--commit");
const SUBJECT = process.env.GMAIL_DELEGATED_USER || "veronica@scopeinbortle1.com";
const key = require("../serviceAccountKey.json");

admin.initializeApp({ credential: admin.credential.cert(key) });
const db = admin.firestore();

const jwt = new JWT({
  email: key.client_email,
  key: key.private_key,
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  subject: SUBJECT,
});

const b64urlDecode = (s) => Buffer.from((s || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

// Walk a Gmail payload tree; prefer text/plain, fall back to a crude text/html strip.
function extractBody(payload) {
  if (!payload) return null;
  let plain = null, html = null;
  const walk = (p) => {
    if (!p) return;
    if (p.mimeType === "text/plain" && p.body?.data && !plain) plain = b64urlDecode(p.body.data);
    else if (p.mimeType === "text/html" && p.body?.data && !html) html = b64urlDecode(p.body.data);
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  if (plain) return plain.trim();
  if (html) return html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  return null;
}
const headerOf = (payload, name) =>
  (payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || null;

(async () => {
  let token;
  try {
    ({ token } = await jwt.getAccessToken());
  } catch (e) {
    console.error("Gmail auth failed:", e.message, "\n(domain-wide delegation may still be propagating)");
    process.exit(1);
  }
  const gget = async (path) => {
    const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${path} :: ${(await r.text()).slice(0, 160)}`);
    return r.json();
  };

  const opps = await db.collection("opportunities").get();
  let threadsSeen = 0, threadsMissing = 0, bodiesFilled = 0, docsScanned = 0;
  let batch = db.batch(), ops = 0;
  const flush = async () => { if (ops) { await batch.commit(); batch = db.batch(); ops = 0; } };

  for (const oppDoc of opps.docs) {
    const threadIds = Array.isArray(oppDoc.data().threadIds) ? oppDoc.data().threadIds : [];
    const msgSnap = await oppDoc.ref.collection("messages").get();
    const byGid = new Map();
    for (const d of msgSnap.docs) { docsScanned++; const gid = d.data().gmailMessageId || d.id; if (gid) byGid.set(gid, d); }

    for (const tid of threadIds) {
      let thread;
      try { thread = await gget(`threads/${tid}?format=full`); }
      catch (e) { threadsMissing++; if (COMMIT) console.log(`  thread ${tid}: ${e.message}`); continue; }
      threadsSeen++;
      for (const gm of thread.messages || []) {
        const doc = byGid.get(gm.id);
        if (!doc) continue;
        const body = extractBody(gm.payload);
        if (!body || body === doc.data().body) continue;
        const update = { body };
        const mid = headerOf(gm.payload, "Message-ID");
        if (mid && !doc.data().rfcMessageId) update.rfcMessageId = mid;
        if (COMMIT) { batch.set(doc.ref, update, { merge: true }); if (++ops >= 400) await flush(); }
        bodiesFilled++;
      }
    }
  }
  if (COMMIT) await flush();

  console.log(`\nOpportunities: ${opps.size} | message docs: ${docsScanned}`);
  console.log(`Threads fetched: ${threadsSeen} | threads not readable: ${threadsMissing}`);
  console.log(`${COMMIT ? "Bodies written" : "Bodies that WOULD be filled"}: ${bodiesFilled}`);
  if (!COMMIT) console.log("\nDRY RUN — nothing written. Re-run with --commit.\n");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
