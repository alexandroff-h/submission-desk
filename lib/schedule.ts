import { SHEET } from "./sheet";
import { amount, stateOf } from "./facts";
import { locationFields, type CheckedFact, type Doc, type Field } from "./types";

/**
 * Reads a schedule of locations with plain code: no model, no cost, the same
 * answer every time. It works on any table whose columns it can name. Every
 * broker names them differently, so an unknown layout returns nothing and the
 * reader agent takes the document instead.
 */
type Column = Field | "town" | "site" | "state" | "zip";
const columns: [Column, RegExp][] = [
  ["town", /^(town|city)$/],
  ["site", /^(location|site|premises)$/],
  ["state", /^(state|st)$/],
  ["zip", /^(zip|zip ?code|post(al)? ?code)$/],
  ["address", /address|street|^addr\b/],
  ["year_built", /built|\bblt\b|constructed|^(year|yr)$/],
  ["area_sqft", /area|sq\.? ?ft|square f/],
  ["construction", /^const\b|construction|building type/],
  ["sprinklers", /sprinkl|^spr?i?n?kl?r?s?\b/],
  ["building_value", /^(building|bldg)s?( value| limit)?$/],
  ["location_value", /^(total|tiv|total (insured )?values?|total tiv)$/],
];
/** A name for the row of totals. "Allentown" and "Summit" are towns. */
const total = /^((grand |sub)?totals?|sum|all( (locations|buildings|sites|premises))?)( value)?:?$/i;
const saysTotal = /\btotals?\b/i;
export const TOTAL = "Total";
/** Words that stand for an empty cell. */
const blank = /^(?:tb[acd]|to (?:follow|come|be (?:confirmed|advised|determined|provided))|pending|awaited|unknown|not (?:known|given|provided|available|stated|sure)|n\/?a|see note|[-\u2013\u2014?.\s]*)$/i;

/** The table in a spreadsheet, with the column that holds each fact. Null when it has no table of locations. */
export function tableOf(doc: Doc) {
  // A PDF leaves no trace of an empty cell, so its rows can slip sideways. The reader agent takes those.
  if (/\.(pdf|jpe?g|png)$/i.test(doc.fileName)) return null;
  // The code reads one table. In a workbook with more sheets, the others can hold facts too, so the agent reads all of it.
  if (doc.text.startsWith(SHEET)) return null;
  const rows = doc.text.split("\n").map((l) => l.split(" | ").map((c) => c.trim()));
  const at = rows.findIndex((r) => r.length > 4 && r.some((c) => /address|street|^addr\b/i.test(c)));
  if (at < 0) return null;
  const where = new Map<Column, number>();
  rows[at].forEach((h, i) => {
    const name = columns.find(([key, like]) => !where.has(key) && like.test(h.toLowerCase()))?.[0];
    if (name) where.set(name, i);
  });
  if (!where.has("town") && where.has("site")) where.set("town", where.get("site")!);
  const body = rows.slice(at + 1).filter((r) => r.length > 1);
  return { head: rows[at], rows: body, where, names: namesOf(body, where) };
}
export type Table = NonNullable<ReturnType<typeof tableOf>>;

/** What each row is called: its town, or the town and street when a town comes up twice. */
function namesOf(rows: string[][], where: Map<Column, number>) {
  const cell = (r: string[], c: Column) => r[where.get(c) ?? -1] || (c === "town" && r[where.get("site") ?? -1]) || "";
  const plain = rows.map((r) => (!cell(r, "address") && (total.test(cell(r, "town")) || (saysTotal.test(cell(r, "town")) && !cell(r, "year_built") && !cell(r, "construction"))) ? TOTAL : cell(r, "town")));
  const count = (xs: string[], x: string) => xs.filter((y) => y.toLowerCase() === x.toLowerCase()).length;
  const long = plain.map((n, i) => (n && n !== TOTAL && count(plain, n) > 1 ? [n, cell(rows[i], "address").split(",")[0]].filter(Boolean).join(", ") : n));
  return long.map((n, i) => (n && n !== TOTAL && count(long, n) > 1 ? `${n} (${long.slice(0, i + 1).filter((x) => x.toLowerCase() === n.toLowerCase()).length})` : n));
}
/** The name of a row that was quoted. */
export const nameOf = (t: Table, cells: string[]) => t.names[t.rows.findIndex((r) => r.join("|").toLowerCase() === cells.join("|").toLowerCase())] ?? cells[t.where.get("town") ?? 0] ?? "";

/** The address of a row. Some schedules keep the town, the state and the ZIP code in columns of their own. */
function addressOf(row: string[], { head, where }: Table) {
  const cell = (c: Column) => { const v = row[where.get(c) ?? -1] ?? ""; return blank.test(v) ? "" : v; };
  const address = cell("address");
  const state = cell("state");
  if (!address || (!state && stateOf(address)) || (state && stateOf(address) === stateOf(state))) return address;
  const city = /^(town|city)$/i.test(head[where.get("town") ?? -1] ?? "") ? cell("town") : "";
  const has = address.toLowerCase().split(",").slice(1).some((p) => p.trim() === city.toLowerCase());
  // A spreadsheet stores a ZIP code as a number, so it can lose its first zero.
  const zip = cell("zip").replaceAll(",", "").replace(/^\d{3,4}$/, (z) => z.padStart(5, "0"));
  return [address, has ? "" : city, `${state} ${zip}`.trim()].filter(Boolean).join(", ");
}

export function readSchedule(doc: Doc): CheckedFact[] {
  const table = tableOf(doc);
  if (!table) return [];
  const { rows, where, names } = table;
  if (!(["town", "address", "year_built", "area_sqft", "construction", "sprinklers", "location_value"] as const).every((c) => where.has(c))) return [];
  // A town or state in a column that has another name: the reader agent takes the sheet, so nothing gets lost.
  if (table.head.some((h, i) => /\b(city|town|state)\b/i.test(h) && ![...where.values()].includes(i))) return [];

  const facts: CheckedFact[] = [];
  const add = (field: Field, location: string | null, cell: string, row: string[]) => {
    const read = readCell(field, cell);
    // A cell that can't be read as what its column says counts as empty, so somebody asks.
    if (read) facts.push({ field, location, ...read, doc: doc.id, quote: row.join(" | "), found: true, code: true });
  };
  rows.forEach((row, i) => {
    const cell = (c: Field) => row[where.get(c) ?? -1] ?? "";
    if (names[i] === TOTAL) {
      add("building_value", null, cell("building_value"), row);
      add("total_value", null, cell("location_value"), row);
    } else if (names[i]) for (const f of locationFields) add(f, names[i], f === "address" ? addressOf(row, table) : cell(f), row);
  });
  return facts;
}

function readCell(field: Field, cell: string) {
  if (blank.test(cell)) return null;
  if (field === "sprinklers") {
    const says = /^y(?:es)?\b/i.test(cell) ? "yes" : /^(?:no|none|n)\b/i.test(cell) ? "no" : null;
    return says && { value: cell, normalized: says };
  }
  if (field === "year_built") {
    const year = cell.match(/\b(1[6-9]|20)\d\d\b/)?.[0];
    return year ? { value: cell, normalized: year } : null;
  }
  const money = field === "building_value" || field === "location_value" || field === "total_value";
  if (!money && field !== "area_sqft") return { value: cell, normalized: cell.toLowerCase() };
  const n = amount(cell);
  return n === null ? null : { value: money ? `$${n.toLocaleString("en-US")}` : `${n.toLocaleString("en-US")} sq ft`, normalized: String(n) };
}
