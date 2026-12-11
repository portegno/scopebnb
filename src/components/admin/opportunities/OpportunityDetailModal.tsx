"use client";

import { useCallback, useEffect, useState } from "react";
import { adminFetch, AdminFetchError } from "@/lib/admin/client";
import { STAGE_LABEL, STAGES } from "@/lib/prospecting/stages";
import type { Draft, Message, Opportunity, OpportunityDetail, Stage } from "@/lib/prospecting/types";
import { authorLabel, fmtDateTime } from "./format";
import { ThreadMessage } from "./ThreadMessage";

const btn =
  "rounded-[4px] border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primaryBtn =
  "rounded-[4px] bg-surface-2 px-3 py-1 text-sm font-semibold text-white hover:bg-surface disabled:opacity-50";
const input =
  "w-full rounded-[4px] border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 outline-none focus:border-slate-500";
const toDateInput = (s: { seconds: number } | null) =>
  s ? new Date(s.seconds * 1000).toISOString().slice(0, 10) : "";

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="border-t border-slate-200 pt-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function OpportunityDetailModal({
  opp,
  canManage,
  onClose,
  onChanged,
}: {
  opp: Opportunity;
  canManage: boolean;
  onClose: () => void;
  onChanged: (o: Opportunity) => void;
}) {
  const [detail, setDetail] = useState<OpportunityDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    adminFetch<{ opportunity: OpportunityDetail }>(`/api/admin/opportunities/${opp.id}`)
      .then((d) => setDetail(d.opportunity))
      .catch(() => setError("Could not load the opportunity."));
  }, [opp.id]);

  useEffect(load, [load]);

  // Shared mutation helper: PATCH/POST, then refresh detail and bubble the summary up.
  const act = useCallback(
    async (path: string, init: RequestInit) => {
      setBusy(true);
      try {
        const res = await adminFetch<{ opportunity?: Opportunity }>(path, init);
        if (res.opportunity) onChanged(res.opportunity);
        load();
        return true;
      } catch (e) {
        alert(e instanceof AdminFetchError ? e.message : "Something went wrong");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [load, onChanged],
  );

  const patch = (body: unknown) =>
    act(`/api/admin/opportunities/${opp.id}`, { method: "PATCH", body: JSON.stringify(body) });

  return (
    <div
      className="fixed inset-y-0 right-0 z-[70] flex items-center justify-center bg-slate-900/30 p-4 sm:p-6"
      style={{ left: "var(--admin-sidebar, 0px)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[4px] bg-white shadow-xl ring-1 ring-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-[4px] bg-white/80 text-slate-400 backdrop-blur hover:bg-slate-100 hover:text-slate-700"
        >
          ✕
        </button>

        {error && <p className="p-6 text-sm text-rose-600">{error}</p>}

        {!error && !detail && <p className="p-6 text-sm text-slate-500">Loading…</p>}

        {detail && (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[360px_1fr]">
            <LeftPanel detail={detail} canManage={canManage} busy={busy} patch={patch} />
            <RightPanel detail={detail} canManage={canManage} busy={busy} act={act} reload={load} />
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left panel: contact + club data, stage, summary, next action, timeline.
// ---------------------------------------------------------------------------

function LeftPanel({
  detail,
  canManage,
  busy,
  patch,
}: {
  detail: OpportunityDetail;
  canManage: boolean;
  busy: boolean;
  patch: (body: unknown) => Promise<boolean>;
}) {
  const [club, setClub] = useState({
    clubName: detail.clubName ?? "",
    country: detail.country ?? "",
    region: detail.region ?? "",
    city: detail.city ?? "",
    website: detail.website ?? "",
    landingUrl: detail.landingUrl ?? "",
  });
  const [summary, setSummary] = useState(detail.summary ?? "");
  const [nextAction, setNextAction] = useState(detail.nextAction ?? "");
  const [followup, setFollowup] = useState(toDateInput(detail.nextFollowupAt));

  const saveField = (patchBody: Record<string, unknown>) => patch({ action: "update", patch: patchBody });
  const move = (to: Stage) => {
    const reason = window.prompt(`Reason for moving to "${STAGE_LABEL[to]}" (optional)`) ?? undefined;
    patch({ action: "move-stage", to, reason });
  };

  return (
    <div className="min-h-0 overflow-y-auto border-slate-200 p-6 md:border-r">
      <input
        value={club.clubName}
        disabled={!canManage}
        onChange={(e) => setClub({ ...club, clubName: e.target.value })}
        onBlur={() => club.clubName !== (detail.clubName ?? "") && saveField({ clubName: club.clubName || null })}
        placeholder="Club / organization"
        className="w-full rounded-[4px] bg-transparent text-lg font-semibold text-slate-800 outline-none focus:bg-slate-50"
      />
      {!detail.nameConfirmed && (
        <p className="mt-0.5 text-xs text-amber-600">
          Name not verified{detail.nameSource ? ` · ${detail.nameSource}` : ""}
        </p>
      )}

      <div className="mt-3 flex items-center gap-2">
        <span className="rounded-[4px] bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">
          {STAGE_LABEL[detail.stage]}
        </span>
        {detail.stageSetManually && (
          <span className="text-[10px] uppercase tracking-wider text-slate-400" title="Set by hand; the rule engine won't move it">
            manual
          </span>
        )}
      </div>

      {canManage && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => patch({ action: "sale" })} className={primaryBtn}>
            Mark won
          </button>
          <button type="button" disabled={busy} onClick={() => patch({ action: "close" })} className={btn}>
            Close out
          </button>
          <select
            disabled={busy}
            value=""
            onChange={(e) => e.target.value && move(e.target.value as Stage)}
            className="rounded-[4px] border border-slate-300 bg-white px-2 py-1 text-sm text-slate-600"
          >
            <option value="">Move to…</option>
            {STAGES.filter((s) => s !== detail.stage).map((s) => (
              <option key={s} value={s}>
                {STAGE_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Summary */}
      <Section title="Summary">
        <textarea
          value={summary}
          disabled={!canManage}
          onChange={(e) => setSummary(e.target.value)}
          onBlur={() => summary !== (detail.summary ?? "") && saveField({ summary: summary || null })}
          rows={4}
          placeholder="Situation summary…"
          className={input}
        />
      </Section>

      {/* Next action */}
      <Section title="Next step">
        <input
          value={nextAction}
          disabled={!canManage}
          onChange={(e) => setNextAction(e.target.value)}
          onBlur={() => nextAction !== (detail.nextAction ?? "") && saveField({ nextAction: nextAction || null })}
          placeholder="Next action…"
          className={input}
        />
        <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
          Follow-up
          <input
            type="date"
            value={followup}
            disabled={!canManage}
            onChange={(e) => setFollowup(e.target.value)}
            onBlur={() => followup !== toDateInput(detail.nextFollowupAt) && saveField({ nextFollowupAt: followup || null })}
            className="rounded-[4px] border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700"
          />
        </label>
      </Section>

      {/* Contacts */}
      <Section title="People">
        <ul className="space-y-2">
          {detail.contacts.map((c) => (
            <li key={c.email} className="rounded-[4px] bg-slate-50 p-2 text-sm">
              <div className="font-medium text-slate-700">{c.name ?? c.email}</div>
              {c.name && <div className="text-xs text-slate-500">{c.email}</div>}
              {c.role && <div className="text-xs text-slate-400">{c.role}</div>}
              <div className="mt-1 flex flex-wrap gap-2">
                <FlagToggle
                  label="Customer"
                  on={!!c.isCustomer}
                  disabled={!canManage || busy}
                  onToggle={() => patch({ action: "contact-flag", email: c.email, flag: "isCustomer", value: !c.isCustomer })}
                />
                <FlagToggle
                  label="Do not contact"
                  on={!!c.doNotContact}
                  disabled={!canManage || busy}
                  onToggle={() => patch({ action: "contact-flag", email: c.email, flag: "doNotContact", value: !c.doNotContact })}
                />
              </div>
            </li>
          ))}
          {detail.contacts.length === 0 && <li className="text-sm text-slate-400">No contacts yet.</li>}
        </ul>
      </Section>

      {/* Club data */}
      <Section title="Club">
        <div className="space-y-2">
          {(detail.macroRegion || detail.locationConfidence) && (
            <p className="text-xs text-slate-500">
              {detail.macroRegion ?? ""}
              {detail.macroRegion && detail.locationConfidence ? " · " : ""}
              {detail.locationConfidence === "probable" ? (
                <span className="text-amber-600">location probable</span>
              ) : detail.locationConfidence ? (
                `location ${detail.locationConfidence}`
              ) : (
                ""
              )}
            </p>
          )}
          {(["country", "region", "city", "website", "landingUrl"] as const).map((f) => (
            <input
              key={f}
              value={club[f]}
              disabled={!canManage}
              onChange={(e) => setClub({ ...club, [f]: e.target.value })}
              onBlur={() => club[f] !== (detail[f] ?? "") && saveField({ [f]: club[f] || null })}
              placeholder={f === "landingUrl" ? "Landing URL" : f === "region" ? "State / province" : f[0].toUpperCase() + f.slice(1)}
              className={input}
            />
          ))}
          {detail.landingUrl && (
            <a href={detail.landingUrl} target="_blank" rel="noopener noreferrer" className="block text-xs text-blue-600 hover:underline">
              Open landing →
            </a>
          )}
        </div>
      </Section>

      {/* Timeline */}
      <Section title="Activity">
        <ul className="space-y-2 text-xs">
          {detail.activity.map((a) => (
            <li key={a.id} className="text-slate-500">
              <span className="text-slate-400">{fmtDateTime(a.at)}</span> · {authorLabel(a.author)} ·{" "}
              <span className="font-medium text-slate-600">{activityLabel(a.type, a.data)}</span>
            </li>
          ))}
          {detail.activity.length === 0 && <li className="text-slate-400">No activity yet.</li>}
        </ul>
      </Section>
    </div>
  );
}

function activityLabel(type: string, data: Record<string, unknown>): string {
  switch (type) {
    case "note":
      return `Note: ${String(data.text ?? "")}`;
    case "stage_change":
      return `Moved ${data.from} → ${data.to}${data.reason ? ` (${data.reason})` : ""}`;
    case "sale":
      return "Marked won";
    case "closed":
      return "Closed out";
    case "draft_created":
      return "Drafted a reply";
    case "draft_discarded":
      return "Discarded a draft";
    case "draft_sent":
      return "Reply sent";
    case "sync":
      return `Synced ${data.added ?? 0} new message(s)`;
    case "contact_flag":
      return `Set ${data.flag} = ${data.value} for ${data.email}`;
    case "created":
      return "Opportunity created";
    default:
      return type;
  }
}

function FlagToggle({ label, on, disabled, onToggle }: { label: string; on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      className={`rounded-[4px] px-2 py-0.5 text-[11px] font-medium disabled:opacity-50 ${
        on ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-500 hover:bg-slate-300"
      }`}
    >
      {on ? "✓ " : ""}
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Right panel: email thread + drafts + notes.
// ---------------------------------------------------------------------------

function RightPanel({
  detail,
  canManage,
  busy,
  act,
  reload,
}: {
  detail: OpportunityDetail;
  canManage: boolean;
  busy: boolean;
  act: (path: string, init: RequestInit) => Promise<boolean>;
  reload: () => void;
}) {
  const [draftBody, setDraftBody] = useState("");
  const [note, setNote] = useState("");

  const base = `/api/admin/opportunities/${detail.id}`;
  const lastInbound = [...detail.messages].reverse().find((m) => m.direction === "in");

  const saveDraft = async () => {
    if (!draftBody.trim()) return;
    const ok = await act(`${base}/drafts`, {
      method: "POST",
      body: JSON.stringify({ body: draftBody, inReplyToMessageId: lastInbound?.gmailMessageId ?? null }),
    });
    if (ok) {
      setDraftBody("");
      reload();
    }
  };

  const recipient = lastInbound?.from ?? detail.contacts.find((c) => !c.doNotContact)?.email ?? "the contact";

  const sendDraft = async (d: Draft) => {
    if (!window.confirm(`Send this reply now to ${recipient} from veronica@scopeinbortle1.com?`)) return;
    await act(`${base}/drafts/${d.id}`, { method: "POST", body: JSON.stringify({ action: "send" }) });
    reload();
  };

  const discardDraft = async (d: Draft) => {
    await act(`${base}/drafts/${d.id}`, { method: "POST", body: JSON.stringify({ action: "discard" }) });
    reload();
  };

  const addNote = async () => {
    if (!note.trim()) return;
    const ok = await act(base, { method: "PATCH", body: JSON.stringify({ action: "note", text: note }) });
    if (ok) {
      setNote("");
      reload();
    }
  };

  return (
    <div className="min-h-0 overflow-y-auto bg-slate-50 p-6">
      {/* Thread */}
      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Thread</h3>
      <div className="mt-2 space-y-2">
        {detail.messages.map((m: Message) => (
          <ThreadMessage key={m.id} message={m} />
        ))}
        {detail.messages.length === 0 && <p className="text-sm text-slate-400">No messages synced yet.</p>}
      </div>

      {/* Drafts */}
      <div className="mt-6 border-t border-slate-200 pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Drafts</h3>
        <div className="mt-2 space-y-2">
          {detail.drafts.map((d) => (
            <div key={d.id} className="rounded-[4px] border border-slate-200 bg-white p-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase tracking-wider text-slate-400">
                  {d.status} · by {authorLabel(d.authoredBy)}
                  {d.sentBy ? ` · sent by ${authorLabel(d.sentBy)}` : ""}
                </span>
                {canManage && d.status === "pending" && (
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => sendDraft(d)} className={primaryBtn}>
                      Send now
                    </button>
                    <button type="button" disabled={busy} onClick={() => discardDraft(d)} className={btn}>
                      Discard
                    </button>
                  </div>
                )}
              </div>
              <p className="whitespace-pre-wrap text-sm text-slate-700">{d.body}</p>
            </div>
          ))}
          {detail.drafts.length === 0 && <p className="text-sm text-slate-400">No drafts.</p>}
        </div>

        {canManage && (
          <div className="mt-3">
            <textarea
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              rows={4}
              placeholder="Draft a reply… (saved as a draft; use Send now to send it)"
              className={input}
            />
            <div className="mt-2 flex items-center justify-between">
              <p className="text-[11px] text-slate-400">Sends from veronica@scopeinbortle1.com, in this thread.</p>
              <button type="button" disabled={busy || !draftBody.trim()} onClick={saveDraft} className={primaryBtn}>
                Save draft
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Internal note */}
      {canManage && (
        <div className="mt-6 border-t border-slate-200 pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Internal note</h3>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="A private note (not sent)…"
            className={`mt-2 ${input}`}
          />
          <div className="mt-2 text-right">
            <button type="button" disabled={busy || !note.trim()} onClick={addNote} className={btn}>
              Add note
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
