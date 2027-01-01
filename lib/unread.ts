import { roundOf } from "./facts";
import type { Doc } from "./types";

export const listed = (xs: (string | number)[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : String(xs[0] ?? ""));

/**
 * What nobody could read: a file, or single pages of one. A file that comes
 * with a later reply closes one of them: the one with its name, or else the
 * oldest. A reply without a file closes nothing. A scan that is still being
 * typed out counts as readable until it turns out that it isn't.
 */
export function unreadIn(docs: Doc[], waived: string[] = []): { id: string; label: string }[] {
  let open: { id: string; name: string; label: string }[] = [];
  for (const round of [...new Set(docs.map((d) => roundOf(d.id)))].sort((a, b) => a - b)) {
    const came = docs.filter((d) => roundOf(d.id) === round && d.fileName !== "Email");
    if (round) {
      const readable = came.filter((d) => (d.text || d.pending) && !d.unread);
      const close = (o?: { id: string }) => void (o && (open = open.filter((x) => x.id !== o.id)));
      const others = readable.filter((d) => { const same = open.find((o) => o.name.toLowerCase() === d.fileName.toLowerCase()); close(same); return !same; });
      others.forEach(() => close(open.find((o) => !waived.includes(o.id))));
      // A file that failed twice is one question.
      open = open.filter((o) => !came.some((d) => d.fileName.toLowerCase() === o.name.toLowerCase()));
    }
    for (const d of came) {
      const label = d.unread ? d.fileName : d.unseen?.length ? `${d.unseen.length > 1 ? "pages" : "page"} ${listed(d.unseen)} of ${d.fileName}` : "";
      if (label) open.push({ id: d.id, name: d.fileName, label });
    }
  }
  return open.filter((o) => !waived.includes(o.id)).map(({ id, label }) => ({ id, label }));
}

/** What a document was like to read, for the record. */
export const docNote = (d: { unread?: unknown; unseen?: number[]; scanned?: unknown }) => (d.unread ? "couldn't be read" : d.unseen?.length ? `${d.unseen.length > 1 ? "pages" : "page"} ${listed(d.unseen)} couldn't be read` : d.scanned ? "typed out by the AI" : "");
/** The documents as the record lists them. */
export const docRows = (docs: Doc[]) => docs.map((d) => ({ name: d.fileName, sha256: d.sha256, ...(docNote(d) && { note: docNote(d) }) }));
