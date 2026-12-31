import { readSheet } from "read-excel-file/node";
import { getDocumentProxy } from "unpdf";
import { sha256 } from "./hash";
import type { Doc, DocKind } from "./types";

export { sha256 };

/** An error whose message is meant for the person on screen. */
export class DocumentError extends Error {}

/** Text of a PDF, line by line. Words on the same height belong to the same line. */
async function pdfText(data: Uint8Array) {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const pages: string[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 30); n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    const lines = new Map<number, { x: number; end: number; text: string }[]>();
    for (const item of items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const y = Math.round(item.transform[5] / 3);
      lines.set(y, [...(lines.get(y) ?? []), { x: item.transform[4], end: item.transform[4] + item.width, text: item.str.trim() }]);
    }
    pages.push(
      [...lines]
        .sort((a, b) => b[0] - a[0])
        .map(([, parts]) =>
          parts
            .sort((a, b) => a.x - b.x)
            .reduce((line, p, i, all) => line + (i === 0 ? "" : p.x - all[i - 1].end > 14 ? " | " : " ") + p.text, ""),
        )
        .join("\n"),
    );
  }
  return pages.join("\n");
}

async function sheetText(data: Uint8Array) {
  const rows = await readSheet(Buffer.from(data));
  const show = (c: unknown) => (c == null ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : typeof c === "number" ? c.toLocaleString("en-US", { useGrouping: Math.abs(c) >= 10_000 }) : String(c).trim());
  return rows
    .map((r) => r.map(show))
    .filter((r) => r.some(Boolean))
    .map((r) => r.join(" | "))
    .join("\n");
}

/** A .csv as the same rows a spreadsheet gives. Knows quoted cells, such as "3,000,000". */
export function csvText(raw: string) {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const first = text.split("\n", 1)[0];
  const by = [",", ";", "\t"].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const row = rows.at(-1)!;
    if (quoted && c === '"' && text[i + 1] === '"') { row[row.length - 1] += '"'; i++; }
    else if (c === '"' && (quoted || !row.at(-1)!.trim())) quoted = !quoted;
    else if (!quoted && c === by) row.push("");
    else if (!quoted && c === "\n") rows.push([""]);
    else row[row.length - 1] += c === "\n" ? " " : c;
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean)).map((r) => r.join(" | ")).join("\n");
}

function guessKind(fileName: string, text: string): DocKind {
  const s = `${fileName}\n${text.slice(0, 400)}`.toLowerCase().replace(/[-_]+/g, " ");
  if (/claims? history|loss run|loss history/.test(s)) return "claims";
  if (/schedule|locations and values|statement of values|year built.*floor area/.test(s)) return "schedule";
  if (/application|proposal form/.test(s)) return "application";
  return "other";
}

/** Reads one file a broker sent. */
export async function readFile(fileName: string, data: Uint8Array, id: string): Promise<Doc> {
  const ext = fileName.toLowerCase().split(".").pop();
  let text: string;
  try {
    if (ext === "pdf") text = await pdfText(data);
    else if (ext === "xlsx") text = await sheetText(data);
    else if (ext === "csv") text = csvText(new TextDecoder().decode(data));
    else if (ext === "txt") text = new TextDecoder().decode(data).replace(/\r/g, "");
    else throw new DocumentError(`${fileName}: use a PDF, an .xlsx spreadsheet, a .csv or a .txt file.`);
  } catch (e) {
    if (e instanceof DocumentError) throw e;
    throw new DocumentError(`${fileName} couldn't be opened. Check that it isn't damaged or locked with a password.`);
  }
  text = text.trim();
  if (!text) throw new DocumentError(`${fileName} has no readable text. It may be a scan, which this version can't read.`);
  if (text.length > 20_000) throw new DocumentError(`${fileName} is too long for this version. The limit is 20,000 characters.`);
  return { id, kind: guessKind(fileName, text), fileName, text, sha256: sha256(data) };
}
