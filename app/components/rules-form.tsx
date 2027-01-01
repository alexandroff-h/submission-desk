"use client";
import { useRouter } from "next/navigation";
import { startTransition, useState } from "react";
import { client, type Person } from "@/config/client";
import { stateNames, type Settings } from "@/config/guide";
import { settingLabel, settingUnit } from "@/lib/settings-text";
import { focusOn } from "./focus";
import { send } from "./send";
import { SwitchTo } from "./switch-to";

type Key = keyof Settings;
/** Values that Dana Whitfield confirmed. The rest are assumptions. */
const confirmed = new Set<Key>(["underwriterAuthority", "seniorAuthority", "claimsHistoryDays"]);
const sections: { title: string; text: string; keys: Key[]; then?: string }[] = [
  { title: "Red flags", text: "Always a no. These files go straight to an underwriter, who confirms the decline. A word is read in its context first, so “no fireworks” doesn't count. When the files don't say what a word is about, the broker gets a neutral question.", keys: ["redFlags", "states", "buildingFlags"] },
  { title: "Who may quote what", text: "A file with nothing left to ask goes straight to the first role whose limit covers it, and there to the person with the fewest open files. Above both limits it goes to the Chief Underwriting Officer.", keys: ["underwriterAuthority", "seniorAuthority"] },
  { title: "Straight to a senior underwriter", text: "Whatever the size, when a file has any of these.", keys: ["oldestYearBuilt", "areaNeedingSprinklers", "referClaims", "referClaimsTotal", "maxRevenue", "maxLiabilityLimit"] },
  { title: "Ask the broker first", text: "Also when a document is missing, a building detail is missing, or two documents disagree.", keys: ["claimsHistoryDays"] },
  { title: "Automatic questions", text: "The broker hears what came in and what's missing, unreadable or doesn't match. A new email gets this within about a minute, while the broker is still there. Each message has a link to ask for a person. Nobody approves it, so the sentences are fixed. It never says that a file may not fit, never declines, and never mentions another broker.", keys: ["firstReply"] },
  { title: "How closely to look", text: "How sure the suggestion is decides how much a person reads. It never decides the file, and one that can end in a quote always gets its key facts checked.", keys: ["quickAt", "readAt"] },
];
const isList = (k: Key) => k === "redFlags" || k === "states" || k === "buildingFlags";
const hint: Partial<Record<Key, string>> = { redFlags: "Words, with commas between them. “Firework” also finds “fireworks”.", states: "Two letters each, with commas between them.", buildingFlags: "Words, with commas between them." };
const typed = (s: Settings) => Object.fromEntries((Object.keys(settingLabel) as Key[]).map((k) => { const v = s[k]; return [k, typeof v === "boolean" ? (v ? "on" : "off") : Array.isArray(v) ? v.join(", ") : k === "oldestYearBuilt" ? String(v) : v.toLocaleString("en-US")]; })) as Record<Key, string>;

export function RulesForm({ saved, editable, chief }: { saved: Settings; editable: boolean; chief: Person }) {
  const router = useRouter();
  /** Only what the person changed, so a rule that someone else approved meanwhile isn't undone. */
  const [edits, setEdits] = useState<Partial<Record<Key, string>>>({});
  const values = { ...typed(saved), ...edits };
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ error?: string; text?: string; at?: Key }>({});
  /** What the change would do. Nothing counts until the person approves it. */
  const [review, setReview] = useState<{ body: Record<string, unknown>; changes: string[]; moved: string[] } | null>(null);
  const edit = (k: Key, v: string) => { setEdits({ ...edits, [k]: v }); setSaid({}); };
  const changed = JSON.stringify(values) !== JSON.stringify(typed(saved));

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    const r = await send<{ changes: string[]; moved: string[]; saved: boolean }>("/api/settings", body);
    setBusy(false);
    if (r.error === undefined) return r.data;
    setReview(null);
    setSaid({ error: r.error, at: r.field as Key | undefined });
    if (r.field) focusOn(`#${r.field}`);
    else router.refresh();
    return null;
  };
  const look = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !changed || review) return;
    setSaid({});
    const body: Record<string, unknown> = {};
    for (const k of Object.keys(settingLabel) as Key[]) {
      const raw = values[k].trim();
      if (isList(k)) body[k] = [...new Set(raw.split(/[,\n]/).map((w) => w.trim()).filter(Boolean).map((w) => (k === "states" ? w.toUpperCase() : w.toLowerCase())))];
      else if (k === "firstReply") body[k] = raw === "on";
      else {
        const n = Number(raw.replace(/[$%,\s]/g, ""));
        if (!raw || !Number.isFinite(n)) { setSaid({ error: "Type a number.", at: k }); return focusOn(`#${k}`); }
        body[k] = n;
      }
    }
    const would = await post(body);
    if (!would) return;
    if (!would.changes.length) { setEdits({}); return setSaid({ text: "These are the rules already in use." }); }
    setReview({ body, ...would });
    focusOn("#review h2");
  };
  const approve = async () => {
    if (busy || !review) return;
    const done = await post({ ...review.body, approve: review.changes });
    if (!done) return;
    setReview(null);
    setSaid({ text: `Approved. The new rules count from now on.${done.moved.length ? ` Now different: ${done.moved.join("; ")}.` : ""}` });
    startTransition(() => { router.refresh(); setEdits({}); });
    focusOn("#said");
  };

  return (
    <form onSubmit={look} className="rules">
      <fieldset disabled={review !== null}>
      <legend className="sr">Rules</legend>
      {sections.map((s) => (
        <section className="block" key={s.title}>
          <h2>{s.title}</h2>
          <p>{s.text}</p>
          <div className="fields">
            {s.keys.map((k) => {
              const unit = settingUnit[k];
              return (
                <div key={k} className={isList(k) ? "field wide" : "field"}>
                  <label htmlFor={k}>{settingLabel[k]} <span className="note">{confirmed.has(k) ? client.short : "assumed"}</span></label>
                  {k === "redFlags" || k === "states" || k === "buildingFlags" ? (
                    <>
                      {editable ? <textarea id={k} rows={2} aria-invalid={said.at === k} aria-describedby={said.at === k ? `${k}-error` : undefined} value={values[k]} onChange={(e) => edit(k, e.target.value)} /> : <ul className="words" id={k}>{saved[k].map((w) => <li key={w}>{k === "states" ? (stateNames[w] ?? w) : w}</li>)}</ul>}
                      {editable && <p className="note">{hint[k]}</p>}
                    </>
                  ) : k === "firstReply" ? (
                    editable ? <span className="unit"><input id={k} type="checkbox" checked={values[k] === "on"} onChange={(e) => edit(k, e.target.checked ? "on" : "off")} />{values[k] === "on" ? "On" : "Off"}</span> : <b id={k}>{saved[k] ? "On" : "Off"}</b>
                  ) : editable ? (
                    <span className="unit">{unit === "$" && "$"}<input id={k} inputMode="numeric" autoComplete="off" aria-invalid={said.at === k} aria-describedby={said.at === k ? `${k}-error` : undefined} value={values[k]} onChange={(e) => edit(k, e.target.value)} />{unit && unit !== "$" && unit}</span>
                  ) : (
                    <b id={k}>{unit === "$" && "$"}{values[k]}{unit === "%" ? "%" : unit && unit !== "$" ? ` ${unit}` : ""}</b>
                  )}
                  {said.at === k && <p className="error" id={`${k}-error`} role="alert">{said.error}</p>}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      </fieldset>
      {review ? (
        <section className="block approval" id="review">
          <h2>Approve this change?</h2>
          <ul>{review.changes.map((c) => <li key={c}>{c}</li>)}</ul>
          <p>{review.moved.length ? `${review.moved.length} open ${review.moved.length === 1 ? "file reads" : "files read"} differently with it: ${review.moved.join("; ")}.` : "No open file changes."} Your approval is kept with your name.</p>
          <div className="actions">
            <button type="button" className="btn main" aria-disabled={busy} onClick={approve}>Approve and use it</button>
            <button type="button" className="btn" onClick={() => { setReview(null); focusOn("#redFlags"); }}>Keep editing</button>
          </div>
        </section>
      ) : (
        <div className="save" role="status">
          {editable ? <button className="btn main" aria-disabled={busy || !changed}>Review the change</button> : <SwitchTo person={chief} />}
          {said.error && !said.at && <p className="error">{said.error}</p>}
          {said.text && <p id="said" tabIndex={-1}>{said.text}</p>}
        </div>
      )}
    </form>
  );
}
