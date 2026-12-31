import { stateNames } from "../config/guide";
import type { CheckedFact, Field } from "./types";

const units: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
/** A whole amount as a person writes it: "$62.2 million", "62,200,000", "36,000 sq ft". Anything else gives null. */
export function amount(s: string) {
  const m = s.trim().toLowerCase().match(/^(?:usd?\s*)?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(thousand|million|billion|mn|bn|k|m|b)?\s*(?:usd|dollars|sq\.?\s*ft\.?|sf|square feet)?$/);
  return m ? Math.round(Number(m[1].replaceAll(",", "") + (m[2] ?? "")) * (units[m[3]] ?? 1)) : null;
}
/** The number in a value that an agent wrote. More forgiving, because it can sit between words. */
export const num = (s: string | undefined) => {
  if (!s || !/\d/.test(s)) return null;
  const n = amount(s) ?? Number(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const sameTown = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

const same = (a: CheckedFact, b: CheckedFact) => a.field === b.field && sameTown(a.location, b.location);
/** Which reply a document came with. 0 is the first submission. */
const roundOf = (doc: string) => Number(doc.match(/^reply-?(\d+)/)?.[1] ?? 0);

/**
 * The facts in force. A person's correction replaces every reading of the same
 * fact, and the broker's reply replaces what earlier documents said about it.
 * A reply that comes after a correction stands next to it, so a difference shows.
 */
export function current(facts: CheckedFact[], corrections: CheckedFact[]) {
  const inForce = (f: CheckedFact) => {
    const clear = facts.filter((x) => same(x, f) && x.found && x.normalized !== "unclear").map((x) => roundOf(x.doc));
    const typed = corrections.find((c) => same(c, f));
    return roundOf(f.doc) >= Math.max(0, ...clear) && (!typed || roundOf(f.doc) > (typed.round ?? 0));
  };
  return [...facts.filter(inForce), ...corrections];
}

export const locationsOf = (facts: CheckedFact[]) => {
  const seen = new Map<string, string>();
  for (const f of facts) if (f.location) seen.set(f.location.trim().toLowerCase(), seen.get(f.location.trim().toLowerCase()) ?? f.location.trim());
  return [...seen.values()];
};
export const find = (facts: CheckedFact[], field: Field, location: string | null = null) => facts.filter((f) => f.field === field && sameTown(f.location, location));

/** One comparable form per value, so "$1,000,000" and "1000000" count as the same. */
export function canonical(field: Field, v: string) {
  const t = v.trim().toLowerCase();
  if (field === "sprinklers" || field === "start_date" || field === "claims_issued") return t;
  const n = num(t);
  return n === null ? t : String(n);
}
/** Wording differs by nature here, so the agents compare these and the code doesn't. */
export const freeText = new Set<Field>(["insured_name", "operations", "address", "construction"]);
export const disagree = (field: Field, readings: CheckedFact[]) => !freeText.has(field) && new Set(readings.map((f) => canonical(field, f.normalized))).size > 1;

/** "12/15/2026", "15 December 2026" and "2026-12-15" as the last of these. */
export function isoDate(v: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(Date.parse(v) || 0).toISOString().startsWith(v) ? v : null;
  const at = Date.parse(`${v} UTC`);
  return Number.isNaN(at) ? null : new Date(at).toISOString().slice(0, 10);
}

const byName = Object.entries(stateNames).map(([code, name]) => [name.toLowerCase(), code] as const).sort((a, b) => b[0].length - a[0].length);
/** The state at the end of a US address: "Dayton, OH 45402", "Miami, Florida" or "Tampa FL 33601, US". */
export function stateOf(address: string): string | null {
  const end = address.trim().replace(/[\s,]*\b(?:usa?|u\.s\.(?:a\.)?|united states(?: of america)?)\.?$/i, "").replace(/[\s,]*\b\d{5}(?:-\d{4})?$/, "").replace(/[\s,.]+$/, "");
  const code = end.match(/[\s,]([a-z]{2})$/i)?.[1];
  // Two small letters after a space can be a word. After a comma, or in capitals, they are a state.
  if (code && stateNames[code.toUpperCase()] && (code === code.toUpperCase() || /,\s*[a-z]{2}$/i.test(end))) return code.toUpperCase();
  const name = end.toLowerCase();
  return byName.find(([n]) => name === n || new RegExp(`[\\s,]${n}$`).test(name))?.[1] ?? null;
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
/** What a person typed, checked and in one form. A string is what's wrong with it. */
export function readTyped(field: Field, typed: string): { value: string; normalized: string } | string {
  const v = typed.trim();
  const t = v.toLowerCase();
  if (freeText.has(field)) return { value: v, normalized: t };
  if (field === "sprinklers") return /^y(es)?$/.test(t) ? { value: "Yes", normalized: "yes" } : /^no?$/.test(t) ? { value: "No", normalized: "no" } : "Choose yes or no.";
  if (field === "start_date" || field === "claims_issued") {
    const day = /\d{4}/.test(t) ? isoDate(t) : null;
    if (!day) return "Type a full date, such as 15 December 2026.";
    if (field === "claims_issued" && Date.parse(day) > Date.now() + 86_400_000) return "That date is in the future.";
    return { value: v, normalized: day };
  }
  if (field === "year_built") return /^(1[6-9]|20)\d\d$/.test(t) && Number(t) <= new Date().getFullYear() + 3 ? { value: t, normalized: t } : "Type a year with four digits, such as 1994.";
  const claims = field === "claims_count" || field === "claims_total";
  const n = claims && /^(none|no|no claims|nil)$/.test(t) ? 0 : amount(v);
  if (n === null) return `Type the whole number, such as ${field === "claims_count" ? "2" : field === "area_sqft" ? "36,000" : "4,500,000"}.`;
  return { value: field === "claims_count" ? String(n) : field === "area_sqft" ? `${n.toLocaleString("en-US")} sq ft` : usd(n), normalized: String(n) };
}
