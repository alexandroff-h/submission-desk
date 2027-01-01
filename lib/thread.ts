import { newestRound, roundOf } from "./facts";
import type { CaseState, CheckedFact, Doc, Submission } from "./types";

/** One email between the broker and the desk. */
export type Message = { at: string; from: "broker" | "desk"; who: string; /** Nobody pressed a button for it. */ auto?: true; subject?: string; body: string; docs: Doc[]; /** From the mail's arrival to an automatic reply. */ seconds?: number };

/** What the broker wrote, without the document that the same file can hold below it. */
const wrote = (docs: Doc[]) => docs.filter((d) => d.kind === "note" || d.kind === "reply").map((d) => (d.fileName === "Email" ? d.text : d.text.split("\n\n")[0])).join("\n\n");
const files = (docs: Doc[]) => docs.filter((d) => d.fileName !== "Email");

/** Every email about one submission, the oldest first. */
export function threadOf({ submission: s, state }: { submission: Submission; state: CaseState }): Message[] {
  const broker = { from: "broker" as const, who: s.broker.name };
  const reply = (at: string, docs: Doc[]): Message => ({ at, ...broker, body: wrote(docs), docs: files(docs) });
  const kept = state.letters ?? [];
  const all: Message[] = [
    { at: s.received, ...broker, subject: s.subject, body: wrote(s.docs), docs: files(s.docs) },
    ...(state.receipts ?? []).map((r): Message => ({ at: r.at, from: "desk", who: "Automatic reply", auto: true, subject: r.subject, body: r.body, docs: [], seconds: r.seconds })),
    ...kept.map((l): Message => (l.docs ? reply(l.at, state.replies.filter((d) => l.docs!.includes(d.id))) : { at: l.at, from: l.from, who: l.by, subject: l.subject, body: l.body ?? "", docs: [] })),
  ];
  // A file from before the letters were kept still has the newest of each.
  const loose = state.replies.filter((d) => !kept.some((l) => l.docs?.includes(d.id)));
  if (loose.length) all.push(reply(state.repliedAt ?? s.received, loose));
  const add = (m: Message) => void (all.some((x) => x.body === m.body) || all.push(m));
  if (state.asked && !state.asked.auto) add({ at: state.asked.at, from: "desk", who: state.asked.by, subject: state.asked.subject, body: state.asked.body, docs: [] });
  if (state.dispute) add({ at: state.dispute.at, ...broker, body: state.dispute.text, docs: [] });
  if (state.final?.message) add({ at: state.final.at, from: "desk", who: state.final.by, body: state.final.message, docs: [] });
  return all.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The values that an automatic reply asked for and that the broker has sent since. */
export function answersIn(state: CaseState, facts: CheckedFact[]): CheckedFact[] {
  if (!newestRound(state.replies)) return [];
  const asked = (state.receipts ?? []).flatMap((r) => r.on.map((o) => ({ ...o, round: r.round })));
  const same = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  return facts.filter((f) => !f.by && f.found && asked.some((o) => o.field === f.field && same(o.location, f.location) && roundOf(f.doc) > o.round));
}
