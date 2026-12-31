import { find } from "./facts";
import { nameOf, TOTAL, tableOf, type Table } from "./schedule";
import { docLabel, fields, type CheckedFact, type Doc, type Field } from "./types";

/** The part of a document that proves one value, small enough to compare at a glance. */
export type Line = { label: string; value: string; hit?: boolean; sum?: boolean };
export type Evidence = { doc: string; from: string; quote: string; field: Field; lines?: Line[]; /** before, the words, after */ text?: [string, string, string] };

export const docName = (d: Doc) => (d.kind === "other" ? d.fileName : docLabel[d.kind]);
const inDollars = new Set<Field>(["building_value", "location_value", "total_value"]);
const shown = (field: Field, cell: string) => (!cell ? "Empty" : inDollars.has(field) && !cell.includes("$") ? `$${cell}` : field === "area_sqft" && /^[\d,]+$/.test(cell) ? `${cell} sq ft` : cell);

export function evidenceOf(docs: Doc[], f: CheckedFact): Evidence | null {
  const doc = docs.find((d) => d.id === f.doc);
  if (!doc) return null;
  const base = { doc: doc.id, from: docName(doc), quote: f.quote, field: f.field };
  const cells = f.quote.split(" | ").map((c) => c.trim());
  if (cells.length > 4) {
    const table = tableOf(doc);
    const col = table?.where.get(f.field === "total_value" ? "location_value" : f.field);
    if (!table || col === undefined) return { ...base, lines: [{ label: fields[f.field].label, value: f.value, hit: true }] };
    if (nameOf(table, cells) === TOTAL) return { ...base, lines: table.rows.flatMap((r, i) => (table.names[i] === TOTAL ? [{ label: TOTAL, value: shown(f.field, r[col]), hit: true, sum: true }] : table.names[i] ? [{ label: table.names[i], value: shown(f.field, r[col]) }] : [])) };
    return { ...base, lines: rowLines(table, cells, f.field, col) };
  }
  if (cells.length > 1) return { ...base, lines: [{ label: cells[0], value: cells.slice(1).filter(Boolean).join(", "), hit: true }] };
  return { ...base, text: sentence(doc.text, f.quote) };
}

/** A line that holds a red-flag word. */
export function lineOf(docs: Doc[], { doc: id, line }: { doc: string; line: string }): Evidence | null {
  const doc = docs.find((d) => d.id === id);
  if (!doc) return null;
  const cells = line.split(" | ").filter(Boolean);
  return { doc: id, from: docName(doc), quote: line, field: "operations", ...(cells.length > 1 ? { lines: [{ label: cells[0], value: cells.slice(1).join(", "), hit: true }] } : { text: ["", line, ""] }) };
}

/** A gap has no words to quote, so this shows the row with the empty cell. */
export function gapOf(docs: Doc[], field: Field, location: string | null): Evidence | null {
  for (const doc of docs) {
    const table = tableOf(doc);
    const col = table?.where.get(field);
    const row = table?.rows.find((_, i) => table.names[i].toLowerCase() === location?.trim().toLowerCase());
    if (table && row && col !== undefined) return { doc: doc.id, from: docName(doc), quote: row.join(" | "), field, lines: rowLines(table, row, field, col) };
  }
  return null;
}

/** The place and enough about it to recognise, then the cell in question. */
function rowLines(table: Table, row: string[], field: Field, col: number): Line[] {
  const cell = (f: Field | "town") => row[table.where.get(f) ?? -1] ?? "";
  const about = field === "sprinklers" ? [cell("year_built") && `built ${cell("year_built")}`, cell("area_sqft") && `${cell("area_sqft")} sq ft`].filter(Boolean).join(", ") : cell("address").replace(/,.*$/, "");
  return [{ label: cell("town") || nameOf(table, row), value: about }, { label: fields[field].label, value: shown(field, row[col]), hit: true }];
}

/** The whole sentence around the quoted words, so they aren't read out of context. */
function sentence(text: string, quote: string): [string, string, string] {
  const words = quote.trim();
  for (const line of text.split("\n")) {
    const at = line.toLowerCase().indexOf(words.toLowerCase());
    if (at < 0) continue;
    const start = Math.max(0, line.slice(0, at).search(/[^.!?]*$/));
    const end = at + words.length;
    const rest = /[.!?]$/.test(words) ? "" : (line.slice(end).match(/^[^.!?]*[.!?]?/)?.[0] ?? "");
    return [line.slice(start, at).trimStart(), line.slice(at, end), rest];
  }
  return ["", words, ""];
}

/** One reading per different value, so agreement shows once. */
export const readingsOf = (facts: CheckedFact[], field: Field, location: string | null) => find(facts, field, location).filter((x, i, all) => all.findIndex((y) => y.normalized.toLowerCase() === x.normalized.toLowerCase()) === i);
