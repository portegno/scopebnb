"use client";

import type { Opportunity } from "@/lib/prospecting/types";
import { clubTitle, daysSince, fmtDateTime, isOverdue, primaryContact } from "./format";

/** A pill-style badge used for the small card flags. */
function Flag({ tone, title, children }: { tone: "amber" | "rose" | "slate" | "sky" | "emerald"; title?: string; children: React.ReactNode }) {
  const tones = {
    amber: "bg-amber-100 text-amber-700",
    rose: "bg-rose-100 text-rose-700",
    slate: "bg-slate-200 text-slate-600",
    sky: "bg-sky-100 text-sky-700",
    emerald: "bg-emerald-100 text-emerald-700",
  } as const;
  return (
    <span title={title} className={`rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * One opportunity card on the Kanban board (requirement section 2). Draggable;
 * clicking it opens the detail sheet.
 */
export function OpportunityCard({
  opp,
  onOpen,
  onDragStart,
}: {
  opp: Opportunity;
  onOpen: () => void;
  onDragStart: (e: React.DragEvent) => void;
}) {
  const person = primaryContact(opp);
  const days = daysSince(opp);
  const overdue = isOverdue(opp);

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onClick={onOpen}
      className="cursor-pointer rounded-[4px] border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-slate-300 hover:shadow"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-800">{clubTitle(opp)}</p>
          {person && (
            <p className="truncate text-xs text-slate-500">{person.name ?? person.email}</p>
          )}
        </div>
        {!opp.nameConfirmed && opp.clubName && <Flag tone="slate" title="Club name not verified">?</Flag>}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
        <span>
          {opp.emailsSent} sent · {opp.emailsReceived} {opp.emailsReceived === 1 ? "reply" : "replies"}
        </span>
        {days != null && (
          <span title={opp.lastMessageAt ? `Last message ${fmtDateTime(opp.lastMessageAt)}` : undefined}>
            {days === 0 ? "today" : `${days}d quiet`}
          </span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {opp.awaitingUs ? (
          <Flag tone="amber" title="They replied and we haven't responded">Waiting for response</Flag>
        ) : opp.emailsReceived > 0 ? (
          <Flag tone="emerald" title="The club has replied (active conversation)">In conversation</Flag>
        ) : opp.lastMessageDirection === "out" ? (
          <span className="text-[10px] uppercase tracking-wider text-slate-400">awaiting their reply</span>
        ) : null}
        {opp.pendingDraftsCount > 0 && (
          <Flag tone="sky" title="Unsent drafts">{opp.pendingDraftsCount} unsent</Flag>
        )}
        {opp.hasBounce && <Flag tone="rose" title="The email bounced">bounced</Flag>}
        {opp.hasAutoResponderOnly && <Flag tone="slate" title="Only an auto-responder replied">auto-reply</Flag>}
      </div>

      {opp.nextFollowupAt && (
        <p className={`mt-2 text-[11px] ${overdue ? "font-semibold text-rose-600" : "text-slate-400"}`}>
          {overdue ? "Follow-up due " : "Follow-up "}
          {new Date(opp.nextFollowupAt.seconds * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
        </p>
      )}
    </div>
  );
}
