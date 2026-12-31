import { amount, isoDate } from "./facts";
import type { CheckedFact, Doc, Fact, Field } from "./types";

const flat = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

/** Numbers and dates can be compared with the quote. Wording, a yes or a no, and "one small claim" can't. */
const numbers = new Set<Field>(["building_value", "total_value", "location_value", "revenue", "liability_limit", "claims_total", "area_sqft", "year_built"]);
const dates = new Set<Field>(["start_date", "claims_issued"]);
function backs(f: Fact) {
  if (numbers.has(f.field)) {
    const n = amount(f.normalized);
    if (!n) return true;
    // The second pattern is for numbers that stand side by side with only a comma between them.
    return [/\d[\d,]*(?:\.\d+)?(?:\s*(?:thousand|million|billion|mn|bn|k|m)\b)?/gi, /\d{1,3}(?:,\d{3})+(?!\d)|\d+/g].some((like) => [...f.quote.matchAll(like)].some((m) => amount(m[0].replace(/,$/, "")) === n));
  }
  if (dates.has(f.field)) {
    const day = isoDate(f.normalized);
    const written = f.quote.match(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}(?:st|nd|rd|th)? [a-z]+,? \d{4}|[a-z]+ \d{1,2}(?:st|nd|rd|th)?,? \d{4}/gi) ?? [];
    return !day || !written.length || written.some((w) => isoDate(w.replace(/(\d)(st|nd|rd|th)\b/i, "$1")) === day);
  }
  return true;
}

/** Looks for each quote in the document it claims to come from, and for the value in the quote. */
export function checkQuotes(facts: Fact[], docs: Doc[]): CheckedFact[] {
  const text = new Map(docs.map((d) => [d.id, flat(d.text)]));
  return facts.map((f) => ({ ...f, found: flat(f.quote).length > 0 && (text.get(f.doc)?.includes(flat(f.quote)) ?? false) && backs(f) }));
}
