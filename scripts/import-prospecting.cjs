/* eslint-disable */
/**
 * Initial load for the prospecting "Oportunidades" section.
 *
 * Reads Verónica's relevamiento CSVs (one row per club, one row per message) and
 * writes `opportunities` + `messages` subcollections to Firestore, computing the
 * same denormalized fields store.syncMessages would. Idempotent: the opportunity
 * doc id is the first Gmail threadId and messages use their Gmail message_id, so
 * re-running upserts rather than duplicating.
 *
 * The contacts CSV is the ENRICHED one (Grok filled locations + names): it adds
 * region / pais / estado_provincia / ciudad / confianza_ubicacion / fuente_ubicacion /
 * nombre_club_verificado. Five clubs appear twice with different Gmail threads and
 * are merged into one opportunity each (see mergeKey).
 *
 * Usage (from the project root):
 *   node scripts/import-prospecting.cjs <contactos.csv> <actividad.csv>            # DRY RUN (no writes)
 *   node scripts/import-prospecting.cjs <contactos.csv> <actividad.csv> --commit   # writes to Firestore
 */
const fs = require("node:fs");
const admin = require("firebase-admin");

const [, , contactosPath, actividadPath, ...flags] = process.argv;
const COMMIT = flags.includes("--commit");
if (!contactosPath || !actividadPath) {
  console.error("Usage: node scripts/import-prospecting.cjs <contactos.csv> <actividad.csv> [--commit]");
  process.exit(1);
}

// ---- tiny RFC4180 CSV parser (handles quotes, embedded commas/newlines) ----
function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  const rows = [];
  let row = [], field = "", inQ = false, i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; i++; continue; }
    if (c === "\r") { i++; continue; }
    if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += c; i++;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}
function readCsv(path) {
  const rows = parseCsv(fs.readFileSync(path, "utf8"));
  const header = rows[0];
  return rows.slice(1).filter((r) => r.some((c) => c && c.trim())).map((r) => {
    const o = {};
    header.forEach((h, i) => (o[h] = (r[i] ?? "").trim()));
    return o;
  });
}

// ---- helpers ----
const STAGE_BY_ESTADO = {
  "cliente/en uso": "won",
  interesado: "likely",
  "evaluando/lo lleva al club": "cold",
  "sin respuesta": "cold",
  "respuesta automática": "cold",
  "rebotó": "no_chance",
  "rechazó": "no_chance",
};
const STAGE_RANK = { won: 4, likely: 3, cold: 2, no_chance: 1, new: 0 };
const splitList = (s) => (s || "").split(";").map((x) => x.trim()).filter(Boolean);
const lower = (s) => (s || "").trim().toLowerCase();

function parsePerson(item) {
  const m = item.trim().match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return m ? { name: m[1].trim(), role: m[2].trim() } : { name: item.trim(), role: null };
}
function toDate(s) {
  if (!s) return null;
  const d = new Date(s.includes("T") ? s : s.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}
function buildContacts(row, won) {
  const emails = [...new Set([...splitList(row.emails), ...splitList(row.emails_rebotados)].map(lower))];
  const persons = splitList(row.persona_contacto).map(parsePerson);
  return emails.map((email, i) => {
    const p = persons[i] || {};
    const c = { email };
    if (p.name) c.name = p.name;
    if (p.role) c.role = p.role;
    if (won && p.role && /reserva/i.test(p.role)) c.isCustomer = true;
    return c;
  });
}

// Duplicate clubs (Grok flagged these): rows matching the same key fold into one opportunity.
function mergeKey(club, i) {
  const c = (club || "").trim();
  if (/astronomy club of tulsa/i.test(c)) return "dup:tulsa";
  if (/salzkammergut/i.test(c)) return "dup:salzkammergut";
  if (c === "Vereniging Werkgroep Astrofotografie") return "dup:werkgroep-nl";
  if (c.startsWith("Vereniging voor Sterrenkunde (VVS)")) return "dup:vvs-be";
  if (c.startsWith("Astronomisk Selskab")) return "dup:astronomisk";
  return `row:${i}`;
}

// ---- parse ----
const contactos = readCsv(contactosPath);
const actividad = readCsv(actividadPath);

// Group messages by threadId.
const msgsByThread = new Map();
for (const r of actividad) {
  const threadId = r.thread_id;
  if (!threadId) continue;
  const tipo = lower(r.tipo);
  const msg = {
    gmailMessageId: r.message_id || null,
    rfcMessageId: null,
    threadId,
    direction: lower(r.direccion) === "saliente" ? "out" : "in",
    from: lower(r.de) || null,
    to: (r.para || "").split(/[;,]/).map((x) => x.trim()).filter(Boolean),
    cc: [],
    subject: r.asunto || null,
    body: null,
    snippet: r.extracto || null,
    date: toDate(r.fecha_ART),
    isBounce: tipo === "rebote",
    isAutoResponder: tipo === "respuesta automática",
  };
  const arr = msgsByThread.get(threadId) || [];
  arr.push(msg);
  msgsByThread.set(threadId, arr);
}

// Parse each club row, then fold duplicates into merge groups (first row wins as primary).
const groups = new Map();
contactos.forEach((row, i) => {
  const key = mergeKey(row.club_organizacion, i);
  const arr = groups.get(key) || [];
  arr.push(row);
  groups.set(key, arr);
});

const opps = [];
const usedThreads = new Set();
for (const [, rows] of groups) {
  const primary = rows[0];
  const won = rows.some((r) => STAGE_BY_ESTADO[lower(r.estado)] === "won");
  const stage = rows
    .map((r) => STAGE_BY_ESTADO[lower(r.estado)] || "cold")
    .reduce((best, s) => (STAGE_RANK[s] > STAGE_RANK[best] ? s : best), "new");

  // union threadIds (preserve order, dedup)
  const threadIds = [...new Set(rows.flatMap((r) => splitList(r.thread_ids_gmail)))];
  const id = threadIds[0] || `club-${opps.length + 1}`;

  // union contacts by email
  const contactsByEmail = new Map();
  for (const r of rows) for (const c of buildContacts(r, won)) {
    const prev = contactsByEmail.get(c.email) || {};
    const merged = { ...prev, ...c };
    if (prev.isCustomer || c.isCustomer) merged.isCustomer = true;
    else delete merged.isCustomer;
    contactsByEmail.set(c.email, merged);
  }
  const contacts = [...contactsByEmail.values()];

  // messages across every thread in the group
  const messages = [];
  for (const t of threadIds) {
    usedThreads.add(t);
    for (const m of msgsByThread.get(t) || []) messages.push(m);
  }
  messages.sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0));

  const emailsSent = messages.filter((m) => m.direction === "out").length;
  const emailsReceived = messages.filter((m) => m.direction === "in" && !m.isBounce && !m.isAutoResponder).length;
  const hasBounce = messages.some((m) => m.isBounce);
  const anyAuto = messages.some((m) => m.direction === "in" && m.isAutoResponder);
  const last = messages[messages.length - 1] || null;

  // notes: per-row notas + enrichment notes + a merge marker
  const noteParts = [];
  for (const r of rows) {
    if (r.notas) noteParts.push(r.notas);
    if (r.notas_enriquecimiento) noteParts.push(`[ubicacion] ${r.notas_enriquecimiento}`);
  }
  if (rows.length > 1) noteParts.unshift(`Merged from ${rows.length} Gmail threads (duplicate club flagged in relevamiento).`);

  opps.push({
    id,
    merged: rows.length,
    estado: primary.estado,
    notas: noteParts.join("\n\n") || null,
    doc: {
      stage,
      clubName: primary.club_organizacion || null,
      nameConfirmed:
        lower(primary.fuente_del_nombre) === "verificado en emails" || !!primary.nombre_club_verificado,
      nameSource: primary.fuente_del_nombre || null,
      nameHints: primary.pistas_nombre_sin_verificar || null,
      country: primary.pais || null,
      region: primary.estado_provincia || null,
      city: primary.ciudad || null,
      macroRegion: primary.region || null,
      locationConfidence: primary.confianza_ubicacion || null,
      website: null,
      landingUrl: primary.landing_club || null,
      contacts,
      summary: primary.resumen_respuesta || null,
      nextAction: primary.proxima_accion_sugerida || null,
      nextFollowupAt: toDate(primary.fecha_sugerida_seguimiento),
      threadIds,
      emailsSent,
      emailsReceived,
      hasBounce,
      hasAutoResponderOnly: emailsReceived === 0 && anyAuto,
      lastMessageAt: last?.date ?? null,
      lastMessageDirection: last?.direction ?? null,
      awaitingUs: !!last && last.direction === "in" && !last.isBounce && !last.isAutoResponder,
      pendingDraftsCount: 0,
      stageSetManually: false,
      stageSetBy: { kind: "system" },
    },
    messages,
  });
}

const unmatched = [...msgsByThread.keys()].filter((t) => !usedThreads.has(t));
const stageCounts = opps.reduce((a, o) => ((a[o.doc.stage] = (a[o.doc.stage] || 0) + 1), a), {});
const macroCounts = opps.reduce((a, o) => ((a[o.doc.macroRegion || "—"] = (a[o.doc.macroRegion || "—"] || 0) + 1), a), {});

// ---- report ----
console.log(`\nParsed ${contactos.length} club rows → ${opps.length} opportunities (after merges).`);
console.log("By stage:", stageCounts);
console.log("By region:", macroCounts);
console.log(`Messages matched: ${opps.reduce((n, o) => n + o.messages.length, 0)} / ${actividad.length} | unmatched threads: ${unmatched.length}`);
console.log(`Merged (duplicate) opportunities: ${opps.filter((o) => o.merged > 1).map((o) => `${o.doc.clubName} (${o.merged})`).join(", ")}`);
console.log(`Opportunities with no name: ${opps.filter((o) => !o.doc.clubName).length} | with a customer contact: ${opps.filter((o) => o.doc.contacts.some((c) => c.isCustomer)).length}`);
const sample = opps.find((o) => o.doc.stage === "won") || opps[0];
console.log("\nSample (won/first):", JSON.stringify({
  id: sample.id, stage: sample.doc.stage, club: sample.doc.clubName,
  country: sample.doc.country, region: sample.doc.region, city: sample.doc.city,
  macroRegion: sample.doc.macroRegion, locationConfidence: sample.doc.locationConfidence,
  contacts: sample.doc.contacts, messages: sample.messages.length,
  emailsSent: sample.doc.emailsSent, emailsReceived: sample.doc.emailsReceived, awaitingUs: sample.doc.awaitingUs,
}, null, 2));

if (!COMMIT) {
  console.log("\nDRY RUN — nothing written. Re-run with --commit to write to Firestore.\n");
  process.exit(0);
}

// ---- write ----
admin.initializeApp({ credential: admin.credential.cert(require("../serviceAccountKey.json")) });
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });
const TS = (d) => (d ? admin.firestore.Timestamp.fromDate(d) : null);
const now = admin.firestore.FieldValue.serverTimestamp();

(async () => {
  let batch = db.batch();
  let ops = 0;
  const flush = async () => { if (ops) { await batch.commit(); batch = db.batch(); ops = 0; } };
  const add = async (ref, data) => { batch.set(ref, data); if (++ops >= 400) await flush(); };

  for (const o of opps) {
    const ref = db.collection("opportunities").doc(o.id);
    await add(ref, {
      ...o.doc,
      nextFollowupAt: TS(o.doc.nextFollowupAt),
      lastMessageAt: TS(o.doc.lastMessageAt),
      createdBy: { kind: "system" },
      createdAt: now,
      updatedAt: now,
    });
    await add(ref.collection("activity").doc("import"), {
      type: "created", author: { kind: "system" }, at: now,
      data: { source: "csv-import", estado: o.estado, stage: o.doc.stage, mergedThreads: o.merged },
    });
    if (o.notas) {
      await add(ref.collection("activity").doc("import-note"), {
        type: "note", author: { kind: "system" }, at: now, data: { text: o.notas },
      });
    }
    for (const m of o.messages) {
      const mref = m.gmailMessageId ? ref.collection("messages").doc(m.gmailMessageId) : ref.collection("messages").doc();
      const { date, ...rest } = m;
      await add(mref, { ...rest, sentAt: TS(date) });
    }
  }
  await flush();
  const count = (await db.collection("opportunities").get()).size;
  console.log(`\nDONE. opportunities in Firestore now: ${count}\n`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
