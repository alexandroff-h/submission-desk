import { NextResponse } from "next/server";
import { ActionError } from "./actions";
import { AgentError } from "./agents";
import { DocumentError, readFile, sha256 } from "./documents";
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

/** The covering note and the files of a form post, as documents. */
export async function docsFrom(form: FormData, prefix: string, noteKind: "note" | "reply"): Promise<Doc[]> {
  const note = String(form.get("note") ?? "").trim();
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0);
  if (files.length > 6) throw new DocumentError("Add up to six files at a time.");
  if (files.reduce((n, f) => n + f.size, 0) > 4_000_000) throw new DocumentError("The files are over 4 MB together. Add smaller ones.");
  if (note.length > 8_000) throw new DocumentError("The message is over 8,000 characters.");
  const docs = await Promise.all(files.map(async (f, i) => readFile(f.name.slice(0, 120), new Uint8Array(await f.arrayBuffer()), `${prefix}file${i + 1}`)));
  return note ? [{ id: `${prefix}note`, kind: noteKind, fileName: "Email", text: note, sha256: sha256(note) }, ...docs] : docs;
}
