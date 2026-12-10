"use client";

import { useState } from "react";
import type { Message } from "@/lib/prospecting/types";
import { fmtDateTime } from "./format";

/**
 * Split a plain-text email body into its new content and the quoted trailer
 * (the previous message). Heuristic: the first "On … wrote:" attribution line,
 * or the first run of ">"-quoted lines, starts the quote.
 */
function splitQuote(body: string): { main: string; quote: string | null } {
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const isAttribution = /^On .+wrote:$/.test(l) || /^-{2,} ?Original Message/i.test(l) || /^_{5,}$/.test(l);
    if (isAttribution || l.startsWith(">")) {
      const main = lines.slice(0, i).join("\n").trimEnd();
      const quote = lines.slice(i).join("\n").trim();
      if (main) return { main, quote: quote || null };
    }
  }
  return { main: body, quote: null };
}

export function ThreadMessage({ message: m }: { message: Message }) {
  const outbound = m.direction === "out";
  const text = m.body ?? m.snippet ?? "";
  const { main, quote } = splitQuote(text);
  const [showQuote, setShowQuote] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Imported rows only carry Gmail's short excerpt (no full body yet).
  const isExcerpt = !m.body && !!m.snippet;
  const longText = main.length > 300 || main.split("\n").length > 8;

  return (
    <div
      className={`rounded-[4px] border p-3 text-sm ${
        outbound ? "border-sky-200 bg-sky-50/60" : "border-slate-200 bg-white"
      } ${m.isBounce ? "border-rose-200 bg-rose-50/60" : ""}`}
    >
      <div className="mb-1 flex items-start justify-between gap-2">
        <div className="min-w-0 text-xs text-slate-500">
          <div className="truncate">
            <span className="font-semibold text-slate-700">{outbound ? "We wrote" : "They wrote"}</span>
            {m.from && <span> · {m.from}</span>}
          </div>
          {m.to.length > 0 && <div className="truncate">To: {m.to.join(", ")}</div>}
          {m.cc.length > 0 && <div className="truncate">Cc: {m.cc.join(", ")}</div>}
        </div>
        <div className="shrink-0 text-right text-[11px] text-slate-400">
          {fmtDateTime(m.sentAt)}
          {m.isBounce && <div className="font-semibold text-rose-600">bounced</div>}
          {m.isAutoResponder && <div className="text-slate-400">auto-reply</div>}
          {isExcerpt && <div className="text-slate-400" title="Short excerpt from import; full text arrives after a Gmail sync">excerpt</div>}
        </div>
      </div>

      {m.subject && <div className="mb-1 text-xs font-medium text-slate-600">{m.subject}</div>}
      <p className={`whitespace-pre-wrap text-slate-700 ${longText && !expanded ? "line-clamp-[8]" : ""}`}>{main}</p>
      {longText && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 text-[11px] font-medium text-slate-500 hover:text-slate-700"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}

      {quote && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowQuote((v) => !v)}
            className="text-[11px] text-slate-400 hover:text-slate-600"
          >
            {showQuote ? "Hide quoted text" : "··· Show quoted text"}
          </button>
          {showQuote && <p className="mt-1 whitespace-pre-wrap border-l-2 border-slate-200 pl-2 text-xs text-slate-400">{quote}</p>}
        </div>
      )}
    </div>
  );
}
