import { docName, gapOf, readingsOf } from "./evidence";
import { find, locationsOf } from "./facts";
import { fields, type CheckedFact, type Doc, type Field, type RuleCheck } from "./types";

/** Where a person can check one reason: a line in a document, a whole document, or one of the facts. */
export type Spot = { label: string; doc?: string; quote?: string; field?: Field; fact?: { field: Field; location: string | null } | "all" };

/** More than this is a list nobody opens. The facts view has the rest. */
const MOST = 4;
/** Without repeats, and only the first few. */
export const trim = (spots: (Spot | null | undefined)[]) => spots.filter((s): s is Spot => Boolean(s)).filter((s, i, all) => all.findIndex((x) => x.doc === s.doc && x.quote === s.quote && JSON.stringify(x.fact) === JSON.stringify(s.fact)) === i).slice(0, MOST);

const nameOf = (docs: Doc[], id: string) => { const d = docs.find((x) => x.id === id); return d && docName(d); };
const label = (f: { field: Field; location: string | null }) => `${fields[f.field].label}${f.location ? `, ${f.location}` : ""}`;

/** The words behind one fact. full: say which fact it is, when the reason doesn't. */
export function spotOf(docs: Doc[], f: CheckedFact | undefined, full = false): Spot | null {
  if (!f) return null;
  if (f.by) return { label: `${label(f)}: ${f.value}, typed by ${f.by}`, fact: { field: f.field, location: f.location } };
  const name = nameOf(docs, f.doc);
  return name ? { label: full ? `${label(f)}: ${f.value}, ${name}` : f.location ? `${f.location}, ${name}` : name, doc: f.doc, quote: f.quote, field: f.field } : null;
}
export const lineSpots = (docs: Doc[], lines: { doc: string; line: string }[]) => trim(lines.map((l) => { const name = nameOf(docs, l.doc); return name ? { label: name, doc: l.doc, quote: l.line, field: "operations" as const } : { label: "Typed by a person", fact: { field: "operations" as const, location: null } }; }));
export const factSpots = (docs: Doc[], facts: (CheckedFact | undefined)[], full = false) => trim(facts.map((f) => spotOf(docs, f, full)));
/** A whole document, for something that no line of it shows. */
export const docSpots = (docs: Doc[], ids: string[]) => trim(ids.map((id) => { const d = docs.find((x) => x.id === id); return d ? { label: d.fileName, doc: id } : null; }));

/** What a rule looked at, so each reason that names one can be checked against the broker's own words. */
export function spotsFor(rule: string, facts: CheckedFact[], rules: RuleCheck | null, docs: Doc[]): Spot[] {
  const all = (f: Field) => [...find(facts, f), ...locationsOf(facts).flatMap((l) => find(facts, f, l))];
  const hits = rules?.hits.filter((h) => h.id === rule) ?? [];
  const on = hits.flatMap((h) => h.on ?? []);
  /** Nothing in the documents shows a gap, so this opens the empty fact. */
  const gone = (targets: { field: Field; location: string | null }[]): Spot[] => targets.map((t) => ({ label: `${label(t)}: missing`, fact: t }));
  switch (rule) {
    case "A1": return factSpots(docs, all("operations"));
    case "A2": return factSpots(docs, all("address"));
    case "A3": return factSpots(docs, all("construction"));
    case "D1": {
      const spots = trim(hits.flatMap((h) => (h.line ? lineSpots(docs, [h.line]) : h.flag?.kind === "building" ? factSpots(docs, find(facts, "construction", h.flag.location)) : h.flag?.kind === "state" ? factSpots(docs, find(facts, "address", h.flag.location)) : [])));
      if (spots.length) return spots;
      // Without a red flag, the reason is about a word that means nothing here or could mean either, or about the industry.
      const words = [...(rules?.unclear ?? []), ...(rules?.cleared ?? [])].flatMap((w) => w.lines);
      return trim([...lineSpots(docs, words), ...factSpots(docs, all("operations"))]);
    }
    case "R1": case "R6": {
      // The limit is checked against the sum of the locations when that is more than any total in the documents.
      const size = (f: CheckedFact) => Number(f.normalized) || 0;
      const stated = all("total_value");
      const parts = all("location_value").sort((a, b) => size(b) - size(a));
      return rules && parts.length && rules.total > Math.max(0, ...stated.map(size)) ? factSpots(docs, [...parts, ...stated], true) : factSpots(docs, stated);
    }
    case "R2": return factSpots(docs, all("year_built").sort((a, b) => Number(a.normalized) - Number(b.normalized)));
    case "R3": return factSpots(docs, all("sprinklers").filter((f) => f.normalized !== "yes"));
    case "R4": return factSpots(docs, [...all("claims_count"), ...all("claims_total")]);
    case "R5": return factSpots(docs, [...all("revenue"), ...all("liability_limit")], true);
    case "K1": { const spots = factSpots(docs, [...all("claims_issued"), ...all("claims_count")]); return spots.length ? spots : gone(on.slice(0, 1)); }
    case "K2": return trim(on.map((t) => { const e = gapOf(docs, t.field, t.location); return e ? { label: `${t.location}, ${e.from}`, doc: e.doc, quote: e.quote, field: t.field } : gone([t])[0]; }));
    case "K4": return factSpots(docs, [...all("insured_name"), ...all("address")], true);
    case "K3": return factSpots(docs, on.flatMap((t) => readingsOf(facts, t.field, t.location)), true);
    case "K5": return lineSpots(docs, rules?.unclear.flatMap((u) => u.lines) ?? []);
    case "Q1": return factSpots(docs, [...all("total_value"), ...all("claims_count")], true);
    default: return [];
  }
}
