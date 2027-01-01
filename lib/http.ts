import { after, NextResponse } from "next/server";
import { ActionError } from "./actions";
import { AgentError, lookWith } from "./agents";
import { DocumentError, readFile, sha256 } from "./documents";
import { saveOriginal, saveTyped, scanAllowed } from "./store";
import type { Doc } from "./types";

/** field: the id of the field that needs another look, so the screen can point at it. */
export const fail = (error: string, status = 400, field?: string) => NextResponse.json({ error, field }, { status });

/** Known problems get their own words. Anything else is logged and gets a plain sentence. */
export async function guarded(job: () => Promise<Response>) {
  try {
    return await job();
  } catch (e) {
    if (e instanceof ActionError || e instanceof DocumentError) return fail(e.message);
    if (e instanceof AgentError) return fail(e.message, 502);
    console.error(e);
    return fail("That didn't work on our side. Try again.", 500);
  }
}

/** All the text of one mail. Above this the agents would be slow and could miss things. */
const LONGEST_MAIL = 180_000;

/** Scans that the model still types out after the upload was answered. */
export type Later = { since: string; doc: Promise<Doc> }[];
/** Saves each scan once it's typed out. The request can end before that, so the host keeps the work going. */
export const finishLater = (ws: string, id: string, later: Later) =>
  void (later.length && after(() => Promise.all(later.map(async ({ doc, since }) => saveTyped(ws, id, await doc, since))).catch((e) => console.error("saving a scan failed", e))));

/**
 * The covering note and the files of a form post, as documents. One bad file
 * doesn't stop the others: it comes back without text, and the desk asks for
 * it again. With `later`, nobody waits here for a scan either. With `id`, each
 * file is also kept as it came, so a person can compare the words with it.
 */
export async function docsFrom(ws: string, form: FormData, prefix: string, noteKind: "note" | "reply", later?: Later, id?: string): Promise<Doc[]> {
  const note = String(form.get("note") ?? "").trim();
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
  if (files.length > 6) throw new DocumentError("Add up to six files at a time.");
  if (files.reduce((n, f) => n + f.size, 0) > 4_000_000) throw new DocumentError("The files are over 4 MB together. Add smaller ones.");
  if (note.length > 8_000) throw new DocumentError("The message is over 8,000 characters.");
  const look = lookWith(() => scanAllowed(ws));
  const since = new Date().toISOString();
  // What the code has read already from files that wait for the model.
  let known = 0;
  // The reader of a PDF can empty the bytes it was given, so each file is kept from a copy.
  const copies: Uint8Array[] = [];
  const typing: { i: number; doc: Promise<Doc> }[] = [];
  const docs = await Promise.all(
    files.map(async (f, i): Promise<Doc> => {
      const [fileName, data, doc] = [f.name.replace(/[^\p{L}\p{N} ._()&+-]+/gu, " ").trim().slice(-80) || "file", new Uint8Array(await f.arrayBuffer()), `${prefix}file${i + 1}`];
      copies[i] = data.slice();
      const blank = { id: doc, kind: "other" as const, fileName, text: "", sha256: sha256(data) };
      let waits = (_: number) => {};
      const starts = new Promise<number>((r) => (waits = r));
      const read = readFile(fileName, data, doc, look && ((f) => (waits(f.known), look(f)))).catch((e): Doc => {
        if (!(e instanceof DocumentError) && !(e instanceof AgentError)) console.error(e);
        return { ...blank, unread: e instanceof DocumentError || e instanceof AgentError ? e.message : `${fileName} couldn't be opened.` };
      });
      const now = await (later ? Promise.race([read, starts]) : read);
      if (typeof now !== "number") return now;
      known += now;
      typing.push({ i, doc: read });
      return { ...blank, pending: since };
    }),
  );
  if (docs.reduce((n, d) => n + d.text.length, note.length + known) > LONGEST_MAIL) throw new DocumentError("That's too much text for one email in this version. Send fewer files at a time.");
  // Only now, so a mail that is refused leaves nothing behind.
  const kept = await Promise.all(files.map(async (_, i) => {
    const as = id && (await saveOriginal(ws, copies[i]));
    return as ? { kept: as, url: `/api/cases/${id}/files/${docs[i].id}?v=${as}` } : {};
  }));
  later?.push(...typing.map(({ i, doc }) => ({ since, doc: doc.then((d) => ({ ...d, ...kept[i] })) })));
  const all = docs.map((d, i) => ({ ...d, ...kept[i] }));
  return note ? [{ id: `${prefix}note`, kind: noteKind, fileName: "Email", text: note, sha256: sha256(note) }, ...all] : all;
}
