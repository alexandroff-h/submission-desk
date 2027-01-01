import { inflateRawSync } from "node:zlib";
import readWorkbook from "read-excel-file/node";
import { sha256 } from "./hash";
import { DocumentError, pdfPages } from "./pdf";
import { SHEET } from "./sheet";
import type { Doc, DocKind } from "./types";

export { DocumentError, sha256 };

/** Types out pictures: a scan or a photo. Gives the text of each page it was asked for. Only the live model can. known: how many characters the code has read from the other pages. */
export type Look = (file: { data: Uint8Array; type: "application/pdf" | "image/jpeg" | "image/png"; pages: number[]; known: number }) => Promise<string[]>;
export const LONGEST_TEXT = 90_000;
/** Pages the model types out of one file, and how long that file can be. */
const MOST_SCANNED = 10;
const LONGEST_SCAN = 30;

/** The cells of one sheet, counted as the grid they span. One value in a far corner makes the reader build everything before it. */
const MOST_CELLS = 200_000;
function cellsIn(xml: string) {
  let [rows, columns] = [0, 0];
  for (const [, letters, digits] of xml.matchAll(/\br\s*=\s*["']([A-Za-z]*)(\d+)["']/g)) {
    rows = Math.max(rows, Number(digits));
    columns = Math.max(columns, [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0));
  }
  return rows * Math.max(1, columns);
}

/** What an .xlsx holds once it's unpacked. A small file can hide gigabytes, so this unpacks it with a limit first. */
function checkSize(data: Uint8Array, name: string, most = 20_000_000) {
  const zip = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const tooLarge = () => new DocumentError(`${name} is too large for this version once it's unpacked.`);
  let left = most;
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0 || end + 22 > zip.length) throw new Error("no directory");
  const [files, start] = [zip.readUInt16LE(end + 10), zip.readUInt32LE(end + 16)];
  // These two values mean that the real numbers stand elsewhere, which only files of over 4 GB need.
  if (files === 0xffff || start === 0xffffffff) throw tooLarge();
  let seen = 0;
  for (let at = start; at + 46 <= zip.length && zip.readUInt32LE(at) === 0x02014b50; at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)) {
    seen++;
    const [method, packed, from] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 42)];
    if (packed === 0xffffffff || from === 0xffffffff) throw tooLarge();
    const body = from + 30 + zip.readUInt16LE(from + 26) + zip.readUInt16LE(from + 28);
    let file = zip.subarray(body, body + packed);
    try {
      if (method === 8) file = inflateRawSync(file, { maxOutputLength: Math.max(1, left) });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
      throw e;
    }
    left -= file.length;
    if (left < 0) throw tooLarge();
    if (cellsIn(file.toString("utf8")) > MOST_CELLS) throw new DocumentError(`${name} has too many rows or columns for this version.`);
  }
  if (!seen || seen !== files) throw new Error("the directory doesn't match");
}

async function sheetText(data: Uint8Array) {
  const show = (c: unknown) => (c == null ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : typeof c === "number" ? c.toLocaleString("en-US", { useGrouping: Math.abs(c) >= 10_000 }) : String(c).replace(/\s+/g, " ").trim());
  const sheets = (await readWorkbook(Buffer.from(data)))
    .map(({ sheet, data: rows }) => ({ sheet, text: rows.map((r) => r.map(show)).filter((r) => r.some(Boolean)).map((r) => r.join(" | ")).join("\n") }))
    .filter((s) => s.text);
  return sheets.length > 1 ? sheets.map((s) => `${SHEET}${s.sheet}\n${s.text}`).join("\n") : (sheets[0]?.text ?? "");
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
  return rows.map((r) => r.map((c) => c.replace(/\s+/g, " ").trim())).filter((r) => r.some(Boolean)).map((r) => r.join(" | ")).join("\n");
}

function guessKind(fileName: string, text: string): DocKind {
  const s = `${fileName}\n${text.slice(0, 400)}`.toLowerCase().replace(/[-_]+/g, " ");
  if (/claims? (history|experience)|loss (runs?|history|summary|experience)/.test(s)) return "claims";
  if (/schedule|locations and values|statement of values|\bsov\b|(year|yr).*built.*(floor area|sq)/.test(s)) return "schedule";
  if (/application|proposal form|applicant information|property section|\bacord ?1[24]\d/.test(s)) return "application";
  return "other";
}

const photos: Record<string, "image/jpeg" | "image/png"> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
const isPicture = (name: string) => new DocumentError(`${name} is a scan or a photo. This demo reads those only with the live model.`);

/** A PDF's text. A page that is only a picture is typed out by `look`. When nobody can, it's named in the text and in `unseen`, and the other pages still count. */
async function pdfText(fileName: string, data: Uint8Array, look?: Look) {
  const pages = await pdfPages(data, fileName, LONGEST_TEXT);
  const pictures = pages.flatMap((p, i) => (p.picture ? [i + 1] : []));
  const text = pages.map((p) => p.text);
  // Where each page starts, so the original can open at the right one.
  const starts = () => (text.length > 1 ? { pages: text.map((_, i) => text.slice(0, i).reduce((n, t) => n + t.split("\n").length, 0)) } : {});
  if (!pictures.length) return { text: text.join("\n"), ...starts() };
  const all = pictures.length === pages.length;
  let typed: string[] | undefined;
  // The page count in a PDF can be wrong on purpose, so this counts the pages in the file too.
  const held = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  if (look && pictures.length <= MOST_SCANNED && Math.max(pages.length, held) <= LONGEST_SCAN)
    try {
      typed = await look({ data, type: "application/pdf", pages: pictures, known: text.reduce((n, t) => n + t.length, 0) });
    } catch (e) {
      if (all || !(e instanceof Error && e.name === "AgentError")) throw e;
    }
  else if (look && all) throw new DocumentError(`${fileName} is a scan of ${pages.length} pages. This version reads scans of up to ${MOST_SCANNED} pages.`);
  if (!typed && all) throw isPicture(fileName);
  pictures.forEach((n, i) => (text[n - 1] = typed ? typed[i] : [text[n - 1], `[Page ${n} is a picture, and nobody has read it.]`].filter(Boolean).join("\n")));
  return { text: text.join("\n"), ...starts(), ...(typed ? { scanned: true as const } : { unseen: pictures }) };
}

/** Reads one file a broker sent. Without `look`, a scan or a photo is refused. */
export async function readFile(fileName: string, data: Uint8Array, id: string, look?: Look): Promise<Doc> {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  let read: { text: string; scanned?: true; unseen?: number[]; pages?: number[] };
  try {
    if (ext === "pdf") read = await pdfText(fileName, data, look);
    else if (ext in photos) {
      if (!look) throw isPicture(fileName);
      read = { text: (await look({ data, type: photos[ext], pages: [1], known: 0 })).join("\n"), scanned: true };
    } else if (ext === "xlsx") {
      checkSize(data, fileName);
      read = { text: await sheetText(data) };
    } else if (ext === "csv") read = { text: csvText(new TextDecoder().decode(data)) };
    else if (ext === "txt") read = { text: new TextDecoder().decode(data).replace(/\r/g, "") };
    else throw new DocumentError(`${fileName} is a kind of file this version can't read. Use a PDF, a JPG or PNG photo, an .xlsx spreadsheet, a .csv or a .txt file.`);
  } catch (e) {
    if (e instanceof DocumentError || (e instanceof Error && e.name === "AgentError")) throw e;
    throw new DocumentError(`${fileName} couldn't be opened. Check that it isn't damaged or locked with a password.`);
  }
  // One space does, and long runs of them would slow down everything that reads the text later.
  const text = read.text.replace(/[^\S\n]{3,}/g, "  ").trim();
  if (!text) throw new DocumentError(`${fileName} has no readable text.`);
  if (text.length > LONGEST_TEXT) throw new DocumentError(`${fileName} is too long for this version. The limit is ${LONGEST_TEXT.toLocaleString("en-US")} characters.`);
  const above = read.text.slice(0, read.text.length - read.text.trimStart().length).split("\n").length - 1;
  if (read.pages) read.pages = read.pages.map((n) => Math.max(0, n - above));
  return { ...read, id, kind: guessKind(fileName, text), fileName, text, sha256: sha256(data) };
}
