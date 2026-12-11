"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { adminFetch, AdminFetchError } from "@/lib/admin/client";
import { useAuth } from "@/lib/firebase/useAuth";
import { useAdminMe } from "@/components/admin/AdminMeContext";
import { OpportunityCard } from "@/components/admin/opportunities/OpportunityCard";
import { OpportunityDetailModal } from "@/components/admin/opportunities/OpportunityDetailModal";
import { clubTitle, daysSince, fmtDate, primaryContact } from "@/components/admin/opportunities/format";
import { STAGE_LABEL } from "@/lib/prospecting/stages";
import type { Opportunity, Stage } from "@/lib/prospecting/types";

const ctrl =
  "h-8 rounded-[4px] border border-slate-300 bg-white px-2 text-sm text-slate-700 outline-none focus:border-slate-500";

/** Board ordering within a column: those awaiting us first, then by days quiet (desc). */
function sortForColumn(a: Opportunity, b: Opportunity): number {
  if (a.awaitingUs !== b.awaitingUs) return a.awaitingUs ? -1 : 1;
  return (daysSince(b) ?? -1) - (daysSince(a) ?? -1);
}

/** How long a dead-ish card stays on the board before it's archived. */
const ARCHIVE_AFTER_DAYS = 31;
/**
 * On the board we only keep the last month of the "not happening" columns
 * (COLD / NO CHANCE): a card with no activity in the last month is archived —
 * hidden from the board, but still found by the search box or a filter chip.
 */
function isArchived(o: Opportunity): boolean {
  // Never hide a ficha that's waiting on our response, however old.
  if (o.awaitingUs) return false;
  // A dead bounce (bounced, no human reply) is archived straight away — off the
  // board, out of the No chance column, still found by search.
  if (o.hasBounce && o.emailsReceived === 0) return true;
  if (o.stage !== "cold" && o.stage !== "no_chance") return false;
  const d = daysSince(o);
  return d === null || d > ARCHIVE_AFTER_DAYS;
}

function isToday(s: { seconds: number } | null): boolean {
  if (!s) return false;
  const d = new Date(s.seconds * 1000);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

/** A ficha whose last message is an outbound we sent today (campaign first touch / bump). */
function sentToday(o: Opportunity): boolean {
  return o.lastMessageDirection === "out" && isToday(o.lastMessageAt);
}

/**
 * Board columns. "Sent today" replaces the old "New, not sent" column (empty now
 * that the bot sends autonomously): it surfaces today's outbound, pulled out of
 * its stage column for the day. The rest are real stages (drop targets).
 */
const BOARD_COLUMNS: { key: string; label: string; stage: Stage | null }[] = [
  { key: "sent_today", label: "Sent today", stage: null },
  { key: "no_chance", label: STAGE_LABEL.no_chance, stage: "no_chance" },
  { key: "cold", label: STAGE_LABEL.cold, stage: "cold" },
  { key: "likely", label: STAGE_LABEL.likely, stage: "likely" },
  { key: "won", label: STAGE_LABEL.won, stage: "won" },
];

export default function AdminOpportunities() {
  const { user } = useAuth();
  const { can } = useAdminMe();
  const canManage = can("prospecting.manage");

  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Opportunity | null>(null);
  const [view, setView] = useState<"board" | "list">("board");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [fAwaiting, setFAwaiting] = useState(false);
  const [fConvo, setFConvo] = useState(false);
  const [fDraft, setFDraft] = useState(false);
  const [fBounced, setFBounced] = useState(false);

  const [lastSync, setLastSync] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(() => {
    if (!user) return;
    setBusy(true);
    setError(null);
    adminFetch<{ opportunities: Opportunity[] }>("/api/admin/opportunities")
      .then((d) => setOpps(d.opportunities))
      .catch((e) =>
        setError(
          e instanceof AdminFetchError && e.status === 403
            ? "Access denied — your account can't view prospecting."
            : "Could not load opportunities.",
        ),
      )
      .finally(() => setBusy(false));
  }, [user]);

  useEffect(load, [load]);

  const refreshLastSync = useCallback(() => {
    adminFetch<{ lastSyncAt: number | null }>("/api/admin/prospecting/sync")
      .then((d) => setLastSync(d.lastSyncAt))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (user) refreshLastSync();
  }, [user, refreshLastSync]);

  const syncGmail = async () => {
    setSyncing(true);
    try {
      const r = await adminFetch<{ scanned: number; created: number }>("/api/admin/prospecting/sync", { method: "POST" });
      load();
      refreshLastSync();
      alert(`Synced ${r.scanned} message(s)${r.created ? `, ${r.created} new opportunit${r.created === 1 ? "y" : "ies"}` : ""}.`);
    } catch (e) {
      alert(e instanceof AdminFetchError ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const replaceOpp = (o: Opportunity) => setOpps((rows) => rows.map((r) => (r.id === o.id ? o : r)));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return opps.filter((o) => {
      if (fAwaiting && !o.awaitingUs) return false;
      if (fConvo && o.emailsReceived === 0) return false;
      if (fDraft && o.pendingDraftsCount === 0) return false;
      if (fBounced && !o.hasBounce) return false;
      if (q) {
        const hay = `${clubTitle(o)} ${o.contacts.map((c) => `${c.name ?? ""} ${c.email}`).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [opps, search, fAwaiting, fConvo, fDraft, fBounced]);

  // A search term or any filter chip reveals archived cards; the pristine board hides them.
  const hasFilter = search.trim() !== "" || fAwaiting || fConvo || fDraft || fBounced;

  const byColumn = useMemo(() => {
    const map: Record<string, Opportunity[]> = { sent_today: [], no_chance: [], cold: [], likely: [], won: [] };
    for (const o of filtered) {
      // Today's outbound (and any stray not-yet-sent "new") goes to "Sent today".
      if (sentToday(o) || o.stage === "new") {
        map.sent_today.push(o);
        continue;
      }
      if (!hasFilter && isArchived(o)) continue;
      map[o.stage]?.push(o);
    }
    for (const key of Object.keys(map)) map[key].sort(sortForColumn);
    return map;
  }, [filtered, hasFilter]);

  // Count hidden-from-board cards per stage, to hint that they exist.
  const archivedByStage = useMemo(() => {
    const m: Record<Stage, number> = { new: 0, no_chance: 0, cold: 0, likely: 0, won: 0 };
    if (hasFilter) return m;
    for (const o of opps) if (isArchived(o)) m[o.stage] += 1;
    return m;
  }, [opps, hasFilter]);

  const moveTo = useCallback(
    async (id: string, to: Stage) => {
      const current = opps.find((o) => o.id === id);
      if (!current || current.stage === to) return;
      const reason = window.prompt(`Reason for moving to "${STAGE_LABEL[to]}" (optional)`) ?? undefined;
      const prev = opps;
      setOpps((rows) => rows.map((o) => (o.id === id ? { ...o, stage: to, stageSetManually: true } : o)));
      try {
        const { opportunity } = await adminFetch<{ opportunity: Opportunity }>(`/api/admin/opportunities/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ action: "move-stage", to, reason }),
        });
        replaceOpp(opportunity);
      } catch (e) {
        setOpps(prev);
        alert(e instanceof AdminFetchError ? e.message : "Could not move the card");
      }
    },
    [opps],
  );

  const exportCsv = () => {
    const cols = [
      "stage", "club", "person", "emailsSent", "emailsReceived", "awaitingUs",
      "daysQuiet", "pendingDrafts", "bounced", "nextFollowup", "country", "landingUrl",
    ];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = filtered.map((o) => [
      STAGE_LABEL[o.stage],
      clubTitle(o),
      primaryContact(o)?.email ?? "",
      o.emailsSent,
      o.emailsReceived,
      o.awaitingUs ? "yes" : "",
      daysSince(o) ?? "",
      o.pendingDraftsCount || "",
      o.hasBounce ? "yes" : "",
      o.nextFollowupAt ? fmtDate(o.nextFollowupAt) : "",
      o.country ?? "",
      o.landingUrl ?? "",
    ]);
    const csv = [cols.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `opportunities-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-background">Opportunities</h1>
        <div className="flex items-center gap-2">
          {canManage && (
            <div className="flex items-center gap-2">
              {lastSync != null && (
                <span className="text-xs text-slate-400">
                  Synced {new Date(lastSync).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
              <button
                type="button"
                onClick={syncGmail}
                disabled={syncing}
                className="h-8 rounded-[4px] border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {syncing ? "Syncing…" : "Sync Gmail"}
              </button>
            </div>
          )}
          <div className="flex rounded-[4px] border border-slate-300 bg-white p-0.5 text-sm">
            {(["board", "list"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-[3px] px-2 py-0.5 ${view === v ? "bg-slate-200 font-medium text-slate-800" : "text-slate-500"}`}
              >
                {v === "board" ? "Board" : "List"}
              </button>
            ))}
          </div>
          <button type="button" onClick={exportCsv} className="h-8 rounded-[4px] border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Export CSV
          </button>
        </div>
      </div>

      {busy ? (
        <p className="mt-6 text-sm text-slate-500">Loading…</p>
      ) : error ? (
        <p className="mt-6 text-sm text-rose-600">{error}</p>
      ) : (
        <>
          {/* Filters */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search club, person or email…"
              className={`${ctrl} w-60`}
            />
            <FilterChip on={fAwaiting} onClick={() => setFAwaiting((v) => !v)}>Waiting for response</FilterChip>
            <FilterChip on={fConvo} onClick={() => setFConvo((v) => !v)}>In conversation</FilterChip>
            <FilterChip on={fDraft} onClick={() => setFDraft((v) => !v)}>With draft</FilterChip>
            <FilterChip on={fBounced} onClick={() => setFBounced((v) => !v)}>Bounced</FilterChip>
            <span className="text-xs text-slate-400">{filtered.length} of {opps.length}</span>
            {view === "board" && !hasFilter && archivedByStage.cold + archivedByStage.no_chance > 0 && (
              <span className="text-xs text-slate-400">
                · board shows the last month of COLD / NO CHANCE; {archivedByStage.cold + archivedByStage.no_chance} older are archived — search to include them
              </span>
            )}
          </div>

          {view === "board" ? (
            <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-5">
              {BOARD_COLUMNS.map((col) => {
                const archived = col.stage === "cold" || col.stage === "no_chance" ? archivedByStage[col.stage] : 0;
                return (
                <div
                  key={col.key}
                  onDragOver={
                    col.stage
                      ? (e) => {
                          e.preventDefault();
                          setDragOver(col.key);
                        }
                      : undefined
                  }
                  onDragLeave={col.stage ? () => setDragOver((d) => (d === col.key ? null : d)) : undefined}
                  onDrop={
                    col.stage
                      ? (e) => {
                          e.preventDefault();
                          const id = e.dataTransfer.getData("text/plain") || dragId;
                          setDragOver(null);
                          setDragId(null);
                          if (id && col.stage) moveTo(id, col.stage);
                        }
                      : undefined
                  }
                  className={`flex min-h-[60vh] flex-col rounded-[4px] border bg-slate-100/70 p-2 ${
                    dragOver === col.key ? "border-accent ring-1 ring-accent" : "border-slate-200"
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between px-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{col.label}</span>
                    <div className="flex items-center gap-1.5">
                      {archived > 0 && (
                        <span
                          className="text-[10px] text-slate-400"
                          title={`${archived} with no activity in the last month are archived (hidden from the board). Search to see them.`}
                        >
                          +{archived} archived
                        </span>
                      )}
                      <span className="rounded-[4px] bg-slate-200 px-1.5 text-xs font-medium text-slate-600">{byColumn[col.key].length}</span>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col gap-2">
                    {byColumn[col.key].map((o) => (
                      <OpportunityCard
                        key={o.id}
                        opp={o}
                        onOpen={() => setSelected(o)}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", o.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDragId(o.id);
                        }}
                      />
                    ))}
                    {byColumn[col.key].length === 0 && <p className="px-1 py-6 text-center text-xs text-slate-400">Empty</p>}
                  </div>
                </div>
                );
              })}
            </div>
          ) : (
            <ListView opps={filtered} onOpen={setSelected} />
          )}
        </>
      )}

      {selected && (
        <OpportunityDetailModal
          opp={selected}
          canManage={canManage}
          onClose={() => setSelected(null)}
          onChanged={(o) => {
            replaceOpp(o);
            setSelected(o);
          }}
        />
      )}
    </div>
  );
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-8 rounded-[4px] border px-3 text-sm font-medium ${
        on ? "border-accent bg-accent/10 text-accent" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
      }`}
    >
      {children}
    </button>
  );
}

function ListView({ opps, onOpen }: { opps: Opportunity[]; onOpen: (o: Opportunity) => void }) {
  if (opps.length === 0) return <p className="mt-8 text-sm text-slate-500">No opportunities match.</p>;
  return (
    <div className="mt-6 overflow-x-auto rounded-[4px] border border-slate-300/70 bg-slate-50">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-100 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-3 py-2 font-medium">Club</th>
            <th className="px-3 py-2 font-medium">Stage</th>
            <th className="px-3 py-2 font-medium">Emails</th>
            <th className="px-3 py-2 font-medium">Quiet</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Follow-up</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {opps.map((o) => (
            <tr key={o.id} className="cursor-pointer hover:bg-slate-100" onClick={() => onOpen(o)}>
              <td className="px-3 py-2.5 align-top">
                <div className="font-medium text-slate-800">{clubTitle(o)}</div>
                <div className="text-xs text-slate-400">{primaryContact(o)?.email ?? ""}</div>
              </td>
              <td className="px-3 py-2.5 align-top text-slate-600">{STAGE_LABEL[o.stage]}</td>
              <td className="px-3 py-2.5 align-top text-slate-600">{o.emailsSent}/{o.emailsReceived}</td>
              <td className="px-3 py-2.5 align-top text-slate-600">{daysSince(o) ?? "—"}d</td>
              <td className="px-3 py-2.5 align-top">
                <div className="flex flex-wrap gap-1">
                  {o.awaitingUs && <span className="rounded-[4px] bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700">Waiting for response</span>}
                  {!o.awaitingUs && o.emailsReceived > 0 && <span className="rounded-[4px] bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-700">In conversation</span>}
                  {o.pendingDraftsCount > 0 && <span className="rounded-[4px] bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-700">{o.pendingDraftsCount} unsent</span>}
                  {o.hasBounce && <span className="rounded-[4px] bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-rose-700">bounced</span>}
                </div>
              </td>
              <td className="px-3 py-2.5 align-top text-slate-600">{o.nextFollowupAt ? fmtDate(o.nextFollowupAt) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
