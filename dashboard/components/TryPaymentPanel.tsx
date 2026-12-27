"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * "Try a payment": the proof page's Buy buttons, on the Overview.
 *
 * WHO IT TALKS TO. The Try-it door (demo/try-it/door.ts), same-origin: on Fly
 * the front (deploy/fly/front.mjs) routes /try/* to the door and everything
 * else to this dashboard. It does NOT go through Fuel's API or this
 * dashboard's session: the door holds the demo agent's key and asks Fuel to
 * pay, so what a reviewer sees is Fuel's controls deciding about a real agent,
 * not a dashboard shortcut around them.
 *
 * WHAT IT SENDS. One of three item names, nothing else. The door builds the
 * payment from its own table (fixed amount, fixed payee: the founder's demo
 * shop) and enforces its own pause switch, daily budget and per-visitor limit
 * before Fuel's caps are even asked.
 *
 * WHERE THERE IS NO DOOR (a local dashboard, any deployment but the demo) the
 * status read fails and this renders nothing at all.
 *
 * WHAT IT SHOWS. The door's own words. Addresses and transaction hashes come
 * back in the door's answer but are never put on screen as text (ADR 0005):
 * a paid attempt is a link to the explorer, labelled in words. (They are in
 * the /try/status response the browser holds: the same public data the proof
 * page shows, accepted here rather than adding a second shape to the door.)
 * For a payment that went through, the panel writes its own sentence rather
 * than the door's, which names the network.
 */

type Outcome =
  | "paid"
  | "held"
  | "refused-rate-limit"
  | "refused-cap"
  | "refused-frozen"
  | "refused-approval"
  | "failed";

interface Attempt {
  at: string;
  kind: "buy" | "complete";
  item: string;
  amountUsd: string;
  outcome: Outcome;
  message: string;
  explorerUrl: string | null;
}

interface DoorStatus {
  open: boolean;
  closedDetail: string | null;
  items: { name: string; amountUsd: string; label: string }[];
  forwardedTodayUsd: string;
  dailyCapUsd: string;
  recent: Attempt[];
}

/** The door's answer to one press: an attempt, or a refusal before Fuel was asked. */
type Answer = { kind: "attempt"; attempt: Attempt } | { kind: "error"; text: string };

const WORDS: Record<Outcome, string> = {
  paid: "Paid",
  held: "Held for approval",
  "refused-rate-limit": "Refused: spending too fast",
  "refused-cap": "Refused: over a spend cap",
  "refused-frozen": "Refused: agent frozen",
  "refused-approval": "Refused: approval not valid",
  failed: "Not completed",
};

const TONE: Record<Outcome, "good" | "watch" | "bad"> = {
  paid: "good",
  held: "watch",
  "refused-rate-limit": "bad",
  "refused-cap": "bad",
  "refused-frozen": "bad",
  "refused-approval": "bad",
  failed: "bad",
};

/** Only an https explorer link is ever made clickable. */
function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function when(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function TryPaymentPanel() {
  const [status, setStatus] = useState<DoorStatus | null>(null);
  const [absent, setAbsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const loaded = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/try/status", { cache: "no-store" });
      const type = r.headers.get("content-type") ?? "";
      if (!r.ok || !type.includes("json")) throw new Error("no door");
      const json = (await r.json()) as DoorStatus;
      if (!Array.isArray(json.items)) throw new Error("not the door");
      setStatus(json);
      setAbsent(false);
      loaded.current = true;
    } catch {
      // Never loaded: there is no door here, so the panel stays out of the way.
      // Loaded before: the demo went offline, which is worth saying.
      if (!loaded.current) setAbsent(true);
      else setStatus((s) => (s ? { ...s, open: false, closedDetail: "The demo is not answering right now." } : s));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function buy(item: string) {
    if (busy) return;
    setBusy(item);
    setAnswer(null);
    try {
      const r = await fetch("/try/buy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ item }),
      });
      const json = (await r.json().catch(() => ({}))) as Partial<Attempt> & { error?: string };
      if (typeof json.outcome === "string" && json.outcome in WORDS) {
        setAnswer({ kind: "attempt", attempt: json as Attempt });
      } else {
        setAnswer({ kind: "error", text: json.error ?? "The demo did not answer. Try again in a moment." });
      }
    } catch {
      setAnswer({ kind: "error", text: "The demo could not be reached. Try again in a moment." });
    } finally {
      setBusy(null);
      void refresh();
    }
  }

  if (absent || status === null) return null;

  const open = status.open;
  const recent = status.recent.slice(0, 5);

  return (
    <section className="section" aria-labelledby="try-heading">
      <p className="eyebrow" id="try-heading">
        Try a payment
      </p>
      <div className="panel panel-pad try-panel">
        <p className="try-lead">
          Press a button and the demo agent asks Fuel to pay the founder&rsquo;s demo shop with real
          money. At most $0.01 a payment and $0.20 a day across the whole demo, and only to
          the founder&rsquo;s own shop.
        </p>

        <p className="try-status" role="status">
          {open
            ? `Open. ${status.forwardedTodayUsd} of today's ${status.dailyCapUsd} used.`
            : `Closed right now: ${status.closedDetail ?? "not available"}`}
        </p>

        <div className="try-buttons">
          {status.items.map((i) => (
            <button
              key={i.name}
              type="button"
              className="btn try-buy"
              disabled={!open || busy !== null}
              onClick={() => void buy(i.name)}
            >
              <span className="try-buy-title">
                {busy === i.name ? "Asking Fuel…" : `Buy ${i.name}`} · {i.amountUsd}
              </span>
              <span className="try-buy-label">{i.label}</span>
            </button>
          ))}
        </div>
        {busy && (
          <p className="try-answer" role="status">
            Fuel is checking the agent&rsquo;s limits, then paying. This takes a few seconds.
          </p>
        )}
        {answer && <AnswerLine answer={answer} />}

        {recent.length > 0 && (
          <>
            <p className="try-recent-title">Recent attempts from this demo</p>
            <ul className="try-recent">
              {recent.map((a, n) => (
                <li key={`${a.at}-${n}`}>
                  <span className="try-when">{when(a.at)}</span>
                  <span className={`pill pill-${TONE[a.outcome] ?? "bad"}`}>{WORDS[a.outcome] ?? a.outcome}</span>
                  <span>
                    {a.kind === "complete" ? "Completed after approval: " : ""}
                    {a.item} {a.amountUsd}
                  </span>
                  {safeHref(a.explorerUrl) && (
                    <a href={safeHref(a.explorerUrl)!} target="_blank" rel="noopener noreferrer">
                      View on the explorer
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function AnswerLine({ answer }: { answer: Answer }) {
  if (answer.kind === "error") {
    return (
      <p className="try-answer try-answer-bad" role="alert">
        {answer.text}
      </p>
    );
  }
  const a = answer.attempt;
  const href = safeHref(a.explorerUrl);
  return (
    <div className={`try-answer try-answer-${TONE[a.outcome]}`} role="status">
      <p>
        <b>{WORDS[a.outcome]}.</b>{" "}
        {a.outcome === "paid" ? `Fuel paid ${a.amountUsd} to the demo shop.` : a.message}
      </p>
      {a.outcome === "paid" && href && (
        <p>
          <a href={href} target="_blank" rel="noopener noreferrer">
            View the payment on the explorer
          </a>
        </p>
      )}
      {a.outcome === "held" && (
        <p>
          Approve it in <Link href="/approvals">Approvals</Link>; the agent completes it within
          about 5 seconds.
        </p>
      )}
    </div>
  );
}
