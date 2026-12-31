"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
  { title: "Red flags", text: "Always a no. These files skip the assistant and go straight to an underwriter, who confirms the decline.", keys: ["redFlags", "states", "buildingFlags"] },
  { title: "Who may quote what", text: "Every file goes straight to the first person whose limit covers it. Above both limits it goes to the Chief Underwriting Officer.", keys: ["underwriterAuthority", "seniorAuthority"] },
  { title: "Straight to a senior underwriter", text: "Whatever the size, when a file has any of these.", keys: ["oldestYearBuilt", "areaNeedingSprinklers", "referClaims", "referClaimsTotal", "maxRevenue", "maxLiabilityLimit"] },
  { title: "Ask the broker first", text: "Also when a document is missing, a building detail is missing, or two documents disagree.", keys: ["claimsHistoryDays"] },
  { title: "How closely to look", text: "How sure the suggestion is decides how much a person reads. It never decides the file, and one that can end in a quote always gets its key facts checked.", keys: ["quickAt", "readAt"] },
];
const isList = (k: Key) => k === "redFlags" || k === "states" || k === "buildingFlags";
const hint: Partial<Record<Key, string>> = { redFlags: "Words, with commas between them. “Firework” also finds “fireworks”.", states: "Two letters each, with commas between them.", buildingFlags: "Words, with commas between them." };
const typed = (s: Settings) => Object.fromEntries((Object.keys(settingLabel) as Key[]).map((k) => { const v = s[k]; return [k, Array.isArray(v) ? v.join(", ") : k === "oldestYearBuilt" ? String(v) : v.toLocaleString("en-US")]; })) as Record<Key, string>;

export function RulesForm({ saved, editable, chief }: { saved: Settings; editable: boolean; chief: Person }) {
  const router = useRouter();
  const [values, setValues] = useState(() => typed(saved));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ error?: string; text?: string; at?: Key }>({});
  const changed = JSON.stringify(values) !== JSON.stringify(typed(saved));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !changed) return;
    const body: Record<string, unknown> = {};
    for (const k of Object.keys(settingLabel) as Key[]) {
      const raw = values[k].trim();
      if (isList(k)) body[k] = [...new Set(raw.split(/[,\n]/).map((w) => w.trim()).filter(Boolean).map((w) => (k === "states" ? w.toUpperCase() : w.toLowerCase())))];
      else {
        const n = Number(raw.replace(/[$%,\s]/g, ""));
        if (!raw || !Number.isFinite(n)) { setSaid({ error: "Type a number.", at: k }); return focusOn(`#${k}`); }
        body[k] = n;
      }
    }
    setBusy(true);
    const r = await send<{ changes: string[]; moved: string[] }>("/api/settings", body);
    setBusy(false);
    if (r.error !== undefined) {
      setSaid({ error: r.error, at: r.field as Key | undefined });
      return r.field ? focusOn(`#${r.field}`) : undefined;
    }
    const n = r.data.moved.length;
    setSaid({ text: n ? `Saved. ${n} open ${n === 1 ? "file reads" : "files read"} differently now: ${r.data.moved.join("; ")}.` : "Saved. No open file changes." });
    router.refresh();
  };

  return (
    <form onSubmit={save} className="rules">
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
                      {editable ? <textarea id={k} rows={2} aria-invalid={said.at === k} aria-describedby={said.at === k ? `${k}-error` : undefined} value={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.value })} /> : <ul className="words" id={k}>{saved[k].map((w) => <li key={w}>{k === "states" ? (stateNames[w] ?? w) : w}</li>)}</ul>}
                      {editable && <p className="note">{hint[k]}</p>}
                    </>
                  ) : editable ? (
                    <span className="unit">{unit === "$" && "$"}<input id={k} inputMode="numeric" autoComplete="off" aria-invalid={said.at === k} aria-describedby={said.at === k ? `${k}-error` : undefined} value={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />{unit && unit !== "$" && unit}</span>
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
      <div className="save" role="status">
        {editable ? <button className="btn main" aria-disabled={busy || !changed}>Save the rules</button> : <SwitchTo person={chief} />}
        {said.error && !said.at && <p className="error">{said.error}</p>}
        {said.text && <p>{said.text}</p>}
      </div>
    </form>
  );
}
