import { client, roleTitle, team, type Member, type Person } from "../config/client";
import type { Settings } from "../config/guide";
import { docsOf } from "./agents";
import { viewOf } from "./case";
import type { Held } from "./policy-system";
import { alreadyAsked, writeReceipt } from "./receipt";
import { redFlagged } from "./rules";
import { addEvent, changeCase, getState, saveState } from "./store";
import type { CaseState, Receipt } from "./types";
import { unreadIn } from "./unread";

/** Brokers are still at their desk for about a minute. When the reading takes longer than this, a short reply goes first. */
export const EARLY_AFTER = 45_000;
/** Older mail is a backlog. It gets its questions too, without a note that we are reading it and without a time to be proud of. */
const FRESH = 10 * 60_000;
/** Who the record names: nobody approved it, so it isn't a person. */
const nameFor = (state: CaseState) => (state.replies.length ? "Automatic reply" : "First reply");

const arrivedAt = ({ submission, state }: Held) => Date.parse(state.replies.length ? (state.repliedAt ?? "") : submission.received);
const sentFor = (state: CaseState) => (state.receipts ?? []).filter((r) => r.round === state.replies.length);
const isFresh = (h: Held) => Date.now() - arrivedAt(h) < FRESH;

async function send(ws: string, self: Held, reply: Omit<Receipt, "at" | "seconds">, timed: boolean) {
  const at = new Date().toISOString();
  const receipt: Receipt = { ...reply, at, ...(timed && isFresh(self) && { seconds: Math.max(1, Math.round((Date.parse(at) - arrivedAt(self)) / 1000)) }) };
  await changeCase(ws, self.submission.id, async () => {
    const now = await getState(ws, self.submission.id);
    await saveState(ws, { ...now, receipts: [...(now.receipts ?? []), receipt], firstResponseAt: now.firstResponseAt ?? at });
  });
  await addEvent(ws, self.submission, { who: nameFor(self.state), role: "rule", what: "Answered the broker automatically", detail: { subject: receipt.subject, body: receipt.body, automatic: true, secondsAfterArrival: receipt.seconds } });
  return receipt;
}

/**
 * Reads the documents, and sees to it that the broker hears back within a
 * minute: with what is missing when the reading is done in time, or else with
 * a short note that the files are in. The rest then follows in a second mail.
 * The note also goes out when the reading fails, so the broker isn't left
 * waiting because of us.
 */
export async function withFirstReply(ws: string, self: Held, all: Held[], settings: Settings, read: () => Promise<Held>, earlyAfter = EARLY_AFTER): Promise<Held> {
  const before = sentFor(self.state);
  if (!settings.firstReply || before.some((r) => !r.early)) return read();
  const fresh = isFresh(self);
  let early: Promise<unknown> | undefined;
  const sendEarly = () => (early ??= before.length ? Promise.resolve() : send(ws, self, writeReceipt(self, settings), true).catch((e) => console.error("first reply failed", e)));
  const timer = fresh ? setTimeout(sendEarly, Math.max(0, arrivedAt(self) + earlyAfter - Date.now())) : undefined;
  let next: Held;
  try {
    next = await read();
  } catch (e) {
    clearTimeout(timer);
    if (fresh) await sendEarly();
    throw e;
  }
  clearTimeout(timer);
  await early;
  const now = await getState(ws, self.submission.id);
  // A scan can have been typed out meanwhile, so this takes the documents as they were read.
  const after: Held = { submission: next.submission, state: { ...next.state, receipts: now.receipts } };
  const view = viewOf(after, all.map((h) => (h === self ? after : h)), team[0], settings);
  const reply = writeReceipt(after, settings, { facts: view.facts, rules: view.rules! });
  // After a short note, only news is worth a second mail.
  if (!sentFor(after.state).length || reply.on.length || reply.files.length) await send(ws, after, reply, next.state.reader!.run.mode === "live");
  return next;
}

/**
 * A red-flag word holds the questions back, because “no fireworks” has one too.
 * Once the agents have read it, they go out: with a question about the word
 * when the documents don't say what it means, and without it when it meant
 * nothing. A real red flag goes to an underwriter, and the broker hears only
 * what that person decides.
 */
export async function withTheRest(ws: string, self: Held, all: Held[], settings: Settings): Promise<CaseState> {
  const { state, submission } = self;
  const sent = sentFor(state);
  if (!settings.firstReply || !state.reader || state.stage !== "assistant" || sent.some((r) => !r.early && (r.on.length || r.files.length || r.words?.length)) || state.dispute || state.handover || state.final) return state;
  const view = viewOf(self, all.map((h) => (h.submission.id === submission.id ? self : h)), team[0], settings);
  if (redFlagged(view.rules)) return state;
  const reply = writeReceipt(self, settings, { facts: view.facts, rules: view.rules! });
  if (!reply.on.length && !reply.files.length && !reply.words?.length) return state;
  await send(ws, self, reply, state.reader.run.mode === "live");
  return getState(ws, submission.id);
}

/** When the automatic replies asked for everything that is open, nobody has to write again. The file waits for the broker. by: the person who says so, when it isn't automatic. */
export async function closeIfAsked(ws: string, self: Held, all: Held[], settings: Settings, members: Member[] = team, by?: Person): Promise<CaseState> {
  const { state, submission } = self;
  const asking = sentFor(state).filter((r) => r.on.length || r.files.length || r.words?.length);
  if (state.stage !== "assistant" || (!by && (state.handover || state.dispute)) || !asking.length) return state;
  const view = viewOf(self, all.map((h) => (h.submission.id === submission.id ? self : h)), members[0], settings, members);
  if (view.outcome !== "ask" || !view.open.length || !view.open.every((i) => alreadyAsked(i, state))) return state;
  // Someone may have changed the file since it was loaded. Then this starts again from what is there now.
  const latest = await getState(ws, submission.id);
  if (JSON.stringify(latest) !== JSON.stringify(state)) return closeIfAsked(ws, { submission, state: latest }, all, settings, members, by);
  const next: CaseState = { ...state, stage: "broker", assignee: undefined, handover: undefined, asked: { subject: asking[0].subject, body: asking.map((r) => r.body).join("\n\n\n"), by: client.short, at: asking.at(-1)!.at, auto: true } };
  await saveState(ws, next);
  await addEvent(ws, submission, { who: by?.name ?? nameFor(state), role: by ? roleTitle[by.role] : "rule", what: "Now waits for the broker, because the automatic reply asked for everything that is open", detail: { waitingFor: view.open.map((i) => i.title) } });
  return next;
}
