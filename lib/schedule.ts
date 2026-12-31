import { amount } from "./facts";
import { locationFields, type CheckedFact, type Doc, type Field } from "./types";

/**
 * Reads a schedule of locations with plain code: no model, no cost, the same
 * answer every time. It works on any table whose columns it can name. Every
 * broker names them differently, so an unknown layout returns nothing and the
 * reader agent takes the document instead.
 */
const columns: [Field | "town", RegExp][] = [
  ["town", /^(location|town|city|site|premises)$/],
  ["address", /address|street/],
  ["year_built", /year.*built|built|constructed/],
  ["area_sqft", /area|sq\.? ?ft|square f/],
  ["construction", /construction|building type/],
  ["sprinklers", /sprinkler/],
  ["building_value", /^building( value|s)?$/],
  ["location_value", /^(total|tiv|total value|total insured value)$/],
];
/** A name for the row of totals. "Allentown" and "Summit" are towns. */
const total = /^((grand |sub)?totals?|sum|all( (locations|buildings|sites|premises))?)( value)?:?$/i;
export const TOTAL = "Total";

/** The table in a document, with the column that holds each fact. Null when it has no table of locations. */
export function tableOf(doc: Doc) {
  const rows = doc.text.split("\n").map((l) => l.split(" | ").map((c) => c.trim()));
  const at = rows.findIndex((r) => r.length > 4 && r.some((c) => /address/i.test(c)));
  if (at < 0) return null;
  const where = new Map<Field | "town", number>();
  rows[at].forEach((h, i) => {
    const name = columns.find(([key, like]) => !where.has(key) && like.test(h.toLowerCase()))?.[0];
    if (name) where.set(name, i);
  });
  const body = rows.slice(at + 1).filter((r) => r.length > 1);
  return { head: rows[at], rows: body, where, names: namesOf(body, where) };
}
export type Table = NonNullable<ReturnType<typeof tableOf>>;

/** What each row is called: its town, or the town and street when a town comes up twice. */
function namesOf(rows: string[][], where: Map<Field | "town", number>) {
  const cell = (r: string[], c: Field | "town") => r[where.get(c) ?? -1] ?? "";
  const plain = rows.map((r) => (total.test(cell(r, "town")) && !cell(r, "address") ? TOTAL : cell(r, "town")));
  const count = (xs: string[], x: string) => xs.filter((y) => y.toLowerCase() === x.toLowerCase()).length;
  const long = plain.map((n, i) => (n && n !== TOTAL && count(plain, n) > 1 ? [n, cell(rows[i], "address").split(",")[0]].filter(Boolean).join(", ") : n));
  return long.map((n, i) => (n && n !== TOTAL && count(long, n) > 1 ? `${n} (${long.slice(0, i + 1).filter((x) => x.toLowerCase() === n.toLowerCase()).length})` : n));
}
/** The name of a row that was quoted. */
export const nameOf = (t: Table, cells: string[]) => t.names[t.rows.findIndex((r) => r.join("|").toLowerCase() === cells.join("|").toLowerCase())] ?? cells[t.where.get("town") ?? 0] ?? "";

export function readSchedule(doc: Doc): CheckedFact[] {
  const table = tableOf(doc);
  if (!table) return [];
  const { rows, where, names } = table;
  if (!(["town", "address", "year_built", "area_sqft", "construction", "sprinklers", "location_value"] as const).every((c) => where.has(c))) return [];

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
    } else if (names[i]) for (const f of locationFields) add(f, names[i], cell(f), row);
  });
  return facts;
}

function readCell(field: Field, cell: string) {
  if (!cell) return null;
  if (field === "sprinklers") return { value: cell, normalized: /^y/i.test(cell) ? "yes" : /^n/i.test(cell) ? "no" : "unclear" };
  if (field === "year_built") {
    const year = cell.match(/\b(1[6-9]|20)\d\d\b/)?.[0];
    return year ? { value: cell, normalized: year } : null;
  }
  const money = field === "building_value" || field === "location_value" || field === "total_value";
  if (!money && field !== "area_sqft") return { value: cell, normalized: cell.toLowerCase() };
  const n = amount(cell);
  return n === null ? null : { value: money ? `$${n.toLocaleString("en-US")}` : `${n.toLocaleString("en-US")} sq ft`, normalized: String(n) };
}
