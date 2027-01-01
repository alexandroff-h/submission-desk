import { z } from "zod";
import { roleTitle, staff, team as everyone, type Member, type Person } from "../config/client";
import { defaults, type Settings } from "../config/guide";
import { draftOffer, draftQuote, flagReason, inRecord, rulesNeed, whyNoQuote } from "./advice";
import { docsOf } from "./agents";
import { canPress, viewOf, type CaseView } from "./case";
import { find, newestRound, readTyped } from "./facts";
import { closeIfAsked } from "./first-reply";
import { money, outcomeLabel } from "./format";
import { createSubmission, declineSubmission, requestQuote, toPolicySystem, type Held } from "./policy-system";
import { isSofter, openRules, redFlagged } from "./rules";
import { addEvent, changeCase, getState, nextEntryNumber, saveState } from "./store";
import { freest, holderOf, isTheirs, openFiles } from "./team";
import { fieldNames, fields, holder, type CaseState, type Doc } from "./types";
import { docRows, unreadIn } from "./unread";
import { versionOf } from "./version";

/** An error whose message is meant for the person on screen. */
export class ActionError extends Error {}

const reason = z.string().trim().min(8, "Write a reason of at least a few words. It goes into the record.").max(1000, "Keep the reason under 1,000 characters.");
export const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("correct"), field: z.enum(fieldNames), location: z.string().max(80).nullable(), value: z.string().trim().min(1, "Type the correct value.").max(200) }),
  z.object({ type: z.literal("undo"), field: z.enum(fieldNames), location: z.string().max(80).nullable() }),
  z.object({ type: z.literal("ask"), subject: z.string().trim().min(3, "Add a subject.").max(200), body: z.string().trim().min(20, "The message is too short. Say what you need from the broker.").max(5000) }),
  z.object({ type: z.literal("settle"), title: z.string().max(300), reason }),
  z.object({ type: z.literal("named") }),
  z.object({ type: z.literal("wait") }),
  z.object({ type: z.literal("pass") }),
  z.object({ type: z.literal("take") }),
  z.object({
    type: z.literal("decide"),
    decision: z.enum(["quote", "decline", "refer", "return"], "Choose what happens next."),
    reason,
    premium: z.number("Type the yearly premium.").positive("Type the yearly premium.").max(100_000_000).optional(),
    deductible: z.number().min(0).max(100_000_000).nullable().optional(),
    message: z.string().trim().max(5000).optional(),
  }),
]);
export type Action = z.infer<typeof Action>;

/** Makes one change by a person, after checking that the file is theirs to change. Every change is written to the record. */
export async function act(ws: string, self: Held, all: Held[], person: Person, action: Action, settings: Settings, team: Member[] = everyone, fromList = false) {
  const { submission: sub, state } = self;
  const has = holderOf(state, team);
  if (action.type === "take") {
    if (holder[state.stage] !== person.role || !has || state.stage === "broker") throw new ActionError("This submission isn't with a colleague in your role.");
    await saveState(ws, { ...state, assignee: person.id });
    return addEvent(ws, sub, { who: person.name, role: roleTitle[person.role], what: `Took it over from ${has.name}`, detail: null });
  }
  if (!isTheirs(state, person, team)) throw new ActionError(state.stage === "closed" ? "This submission is already decided." : `This submission is with ${has?.name ?? `the ${roleTitle[holder[state.stage]!]}`} now.`);
  const view = viewOf(self, all, person, settings, team);
  // What the suggestion became once a person typed or settled something.
  const moved = view.suggested && view.suggested !== self.state.triage?.recommendation ? view.suggested : undefined;
  person = view.person;
  const payload = toPolicySystem(self, view.facts);
  const at = new Date().toISOString();
  const save = async (next: CaseState, what: string, detail: unknown) => {
    // Whoever works on a file that nobody had yet keeps it.
    await saveState(ws, next.stage === state.stage && next.stage !== "broker" ? { ...next, assignee: person.id } : next);
    await addEvent(ws, sub, { who: person.name, role: roleTitle[person.role], what, detail });
  };
  const same = (f: { field: string; location: string | null }, a: { field: string; location: string | null }) => f.field === a.field && (f.location ?? "") === (a.location ?? "");

  const since = (at?: string) => Boolean(at && (!state.triage || at > state.triage.run.at));

  switch (action.type) {
    case "correct": {
      if (!state.reader) throw new ActionError("Wait until the documents are read.");
      const before = find(view.facts, action.field, action.location).map((f) => f.value);
      const typed = readTyped(action.field, action.value);
      if (typeof typed === "string") throw new ActionError(typed);
      const over = state.corrections.find((c) => same(c, action));
      const clean = over ? over.clean && since(over.at) : !state.stale;
      const fact = { field: action.field, location: action.location, ...typed, doc: "", quote: "", found: true, by: person.name, at, ...(clean && { clean: true as const }), round: newestRound(state.replies) };
      return save({ ...state, corrections: [...state.corrections.filter((c) => !same(c, action)), fact], stale: true }, `Corrected ${fields[action.field].label.toLowerCase()}${action.location ? ` for ${action.location}` : ""}`, { before, after: typed.value });
    }
    case "undo": {
      const corrections = state.corrections.filter((c) => !same(c, action));
      // When the agents never saw the value, and nothing else changed since, everything is as they left it.
      const gone = state.corrections.find((c) => same(c, action));
      const back = Boolean(gone?.clean && since(gone.at));
      const stale = !back || [...corrections.map((c) => c.at), state.brokerNamed?.at, state.reopened].some(since);
      return save({ ...state, corrections, stale, ...(!back && { reopened: at }) }, `Undid the correction of ${fields[action.field].label.toLowerCase()}${action.location ? ` for ${action.location}` : ""}`, null);
    }
    case "settle": {
      const issue = view.open.find((i) => i.title === action.title);
      if (!issue) throw new ActionError("This question is already settled.");
      if (issue.kind === "duplicate" || rulesNeed(issue, state, view.rules!)) throw new ActionError("The rules need this answer. Type the value, or ask the broker.");
      // Nobody has to say twice that an unreadable file doesn't matter.
      const files = issue.file ? unreadIn(docsOf(self)).filter((u) => u.label === issue.file).map((u) => u.id) : [];
      return save({ ...state, ...(files.length && { waived: [...(state.waived ?? []), ...files] }), settled: [...(state.settled ?? []), { title: issue.title, reason: action.reason, by: person.name, at, ...(issue.words && { words: issue.words }) }] }, `Settled a question: ${issue.title}`, { reason: action.reason });
    }
    case "named": {
      if (view.twins.every((t) => t.settled)) throw new ActionError("No other broker's submission is open here.");
      const quoted = view.twins.find((t) => t.quoted);
      if (quoted) throw new ActionError(`${quoted.firm} already has a quote for this business, so nobody can quote it here too.`);
      // The insured can change their mind. Then the other file gets its question back.
      for (const t of view.twins.filter((t) => t.named)) {
        const other = all.find((h) => h.submission.id === t.id)!;
        await saveState(ws, { ...other.state, brokerNamed: undefined, reopened: at, stale: true });
        await addEvent(ws, other.submission, { who: person.name, role: roleTitle[person.role], what: `Reopened the broker question: the insured named ${sub.broker.firm}`, detail: null });
      }
      return save({ ...state, brokerNamed: { by: person.name, at, over: view.twins.map((t) => t.id) }, stale: true }, `Settled the broker: the insured named ${sub.broker.firm}`, { otherBrokers: view.twins.map((t) => t.firm) });
    }
    case "ask": {
      if (state.stage !== "assistant") throw new ActionError("This submission isn't ready for a mail to the broker.");
      const edited = action.body !== state.checker?.email?.body || action.subject !== state.checker?.email?.subject;
      const asked = { subject: action.subject, body: action.body, by: person.name, at };
      return save({ ...state, stage: "broker", assignee: undefined, asked, letters: [...(state.letters ?? []), { at, from: "desk", by: person.name, subject: asked.subject, body: asked.body }], handover: undefined, firstResponseAt: state.firstResponseAt ?? at }, "Approved the mail to the broker", { ...asked, changedByPerson: edited, confidence: inRecord(view.confidence), suggestionNow: moved });
    }
    case "wait": {
      // The automatic reply asked for all of it, so there is nothing new to write.
      const next = await closeIfAsked(ws, self, all, settings, team, person);
      if (next.stage !== "broker") throw new ActionError("Something is still open that the automatic reply didn't ask for. Write to the broker.");
      return;
    }
    case "pass": {
      if (!state.triage) throw new ActionError("Wait until the agents finish.");
      const { person: to, why } = view.route!;
      const policy = state.policy ?? createSubmission(await nextEntryNumber(ws), payload);
      return save({ ...state, stage: to.role as CaseState["stage"], assignee: to.id, policy, handover: undefined, flagged: false }, `Passed to ${to.name}`, { route: why, person: whoGotIt(to, team, all), confidence: inRecord(view.confidence), suggestionNow: moved, rulesVersion: versionOf(settings), policySystem: policy, sent: payload, facts: snapshot(view.facts), openQuestions: view.open.map((i) => i.title) });
    }
    case "decide": {
      if (person.role === "assistant") throw new ActionError("An underwriter decides. Pass the file on.");
      const basis = { reason: action.reason, agentSuggestion: state.triage?.recommendation, confidence: inRecord(view.confidence), suggestionNow: moved, guideCheck: view.rules, rulesVersion: versionOf(settings), rules: settings, agentVersion: state.triage?.run.version, facts: snapshot(view.facts), documents: docRows(docsOf(self)) };
      if (action.decision === "return") return save({ ...state, stage: "assistant", assignee: view.to.assistant.id, handover: { reason: action.reason, by: person.name, at, back: true } }, `Sent back to ${view.to.assistant.name}`, { reason: action.reason });
      if (action.decision === "refer") {
        const to = view.to.up;
        if (!to) throw new ActionError("Nobody has higher authority than you. Quote, decline or send it back.");
        return save({ ...state, stage: to.role as "senior" | "chief", assignee: to.id, handover: { reason: action.reason, by: person.name, at, back: false } }, `Referred to ${to.name}`, basis);
      }
      const stop = action.decision === "quote" ? whyNoQuote(view) : "";
      if (stop) throw new ActionError(stop);
      const against = action.decision !== state.triage?.recommendation || (view.rules && isSofter(action.decision, view.rules.floor));
      const entry = state.policy ?? createSubmission(await nextEntryNumber(ws), payload);
      const quote = action.decision === "quote" ? { premium: action.premium ?? 0, deductible: action.deductible ?? null, conditions: draftQuote(view.facts).conditions } : undefined;
      if (quote && !quote.premium) throw new ActionError("Type the yearly premium. The desk never sets a price.");
      const policy = quote ? requestQuote(entry, payload) : declineSubmission(entry);
      if (quote && policy.status !== "Quoted") throw new ActionError(`The policy system can't quote this yet. ${policy.errors.join(" ")}`);
      // A message that a person changed can't name other amounts than the ones that are saved.
      if (quote && action.message && !says(action.message, money(quote.premium))) throw new ActionError(`The message gives another premium. It has to say ${money(quote.premium)}.`);
      if (quote?.deductible && action.message && !says(action.message, money(quote.deductible))) throw new ActionError(`The message leaves out the deductible. It has to say ${money(quote.deductible)}.`);
      const message = quote ? action.message || draftOffer(sub, view.insured, view.facts, quote, person.name) : action.decision === "decline" ? action.message || view.declineMessage : undefined;
      const filledIn = action.decision === "decline" && redFlagged(view.rules) && action.reason === flagReason(view.rules);
      const final = { decision: action.decision, reason: action.reason, by: person.name, role: person.role, at, ...(filledIn && { filledIn }), ...(view.suggested && view.confidence && { suggested: { outcome: state.triage!.recommendation, ...(moved && { now: moved }), sure: view.confidence.score } }), ...(quote && { quote }), ...(message && { message }) };
      return save({ ...state, stage: "closed", final, policy, ...(message && { letters: [...(state.letters ?? []), { at, from: "desk" as const, by: person.name, body: message }] }), firstResponseAt: state.firstResponseAt ?? at }, `Decided: ${outcomeLabel[action.decision].toLowerCase()}`, { ...basis, reasonFilledIn: filledIn, confirmedFromList: fromList || undefined, authority: person.authority, quote, ...(quote ? { quoteMessage: message } : { declineMessage: message }), policySystem: policy, differsFromSuggestionOrGuide: Boolean(against) });
    }
  }
}

/** The amount as it stands, not as the start of a longer number: "$14,200" isn't in "$14,2000". */
const says = (text: string, sum: string) => new RegExp(`${sum.replace(/[$.]/g, "\\$&")}(?![,.]?\\d)`).test(text);

/** Why this person and not a colleague, for the record. */
const whoGotIt = (to: Person, team: Member[], all: Held[]) => {
  const same = team.filter((p) => p.role === to.role);
  const n = openFiles(all, to.id);
  return same.length < 2 ? `${to.name} is the only ${roleTitle[to.role]}` : `${to.name} had the fewest open files (${n}) of ${same.length} people in this role${same.some((p) => p.away) ? `. Away: ${same.filter((p) => p.away).map((p) => p.name).join(", ")}` : ""}`;
};

/** The same for an assistant, who can get a file because of the other broker's. */
const whyAssistant = (view: CaseView, team: Member[], all: Held[]) => {
  const to = view.to.assistant;
  return view.twins.some((t) => all.find((h) => h.submission.id === t.id)?.state.assignee === to.id) ? `${to.name} has the other broker's file for this business` : whoGotIt(to, team, all);
};

/**
 * Gives a prepared file to one person, without anyone pressing a button.
 * A red flag goes straight to an underwriter, and so does a file with nothing
 * left to ask: the first person who may decide it. An assistant gets only what
 * the desk couldn't settle with the broker by itself.
 * known: the agents saw the rules in force. hold: a person is working on it and
 * keeps it. Only a red flag still moves it.
 */
export async function handOn(ws: string, self: Held, all: Held[], settings: Settings, team: Member[] = everyone, { known = true, hold = false } = {}): Promise<CaseState> {
  const { state, submission } = self;
  // A file that a person sent back, or a broker disputed, stays with the person who has it.
  if (state.stage !== "assistant" || !state.triage || state.dispute || state.handover) return state;
  const view = viewOf(self, all, team[0], settings, team);
  const red = redFlagged(view.rules);
  // The checker can note why a file doesn't fit without having a question. That isn't something to ask, so a decline doesn't wait for it.
  const noted = view.outcome === "decline" && !state.checker?.email && !openRules(view.rules!).length && view.open.every((i) => i.kind === "unclear");
  const ready = !red && known && !hold && view.outcome !== "ask" && (!view.open.length || noted);
  if (!red && !ready && view.holder) return state;
  // Someone may have changed the file since it was loaded. Then this starts again from what is there now.
  const latest = await getState(ws, submission.id);
  if (JSON.stringify(latest) !== JSON.stringify(state)) return handOn(ws, { submission, state: latest }, all, settings, team, { known, hold });
  const event = async (next: CaseState, who: string, what: string, detail: object) => {
    await saveState(ws, next);
    await addEvent(ws, submission, { who, role: "rule", what, detail });
    return next;
  };
  if (!red && !ready) {
    const to = view.to.assistant;
    return event({ ...state, assignee: to.id }, "Routing", `Given to ${to.name}`, { person: whyAssistant(view, team, all), openQuestions: view.open.map((i) => i.title), confidence: inRecord(view.confidence) });
  }
  const to = view.route!.person;
  const stage = to.role as CaseState["stage"];
  const person = whoGotIt(to, team, all);
  if (red) {
    const clear = known && canPress(state, view.rules, view.confidence);
    return event({ ...state, stage, assignee: to.id, flagged: clear }, "Red flag", !known ? `A changed rule sent it to ${to.name}` : clear ? `Sent to ${to.name} to confirm a decline` : `Sent to ${to.name} to decide`, { reason: view.rules!.hits.filter((h) => h.outcome === "decline").map((h) => h.text).join(" "), ...(to.role !== "underwriter" && { route: view.route!.why }), person, confidence: inRecord(view.confidence), rulesVersion: versionOf(settings) });
  }
  const payload = toPolicySystem(self, view.facts);
  const policy = state.policy ?? createSubmission(await nextEntryNumber(ws), payload);
  return event({ ...state, stage, assignee: to.id, policy, flagged: false }, "Routing", `Went straight to ${to.name}, because nothing is left to ask`, { route: view.route!.why, person, confidence: inRecord(view.confidence), rulesVersion: versionOf(settings), policySystem: policy, sent: payload, facts: snapshot(view.facts) });
}

/** A changed rule can put a red flag on a file that was already prepared. An underwriter opens it, because the agents hadn't seen that rule. */
export async function routeNewFlags(ws: string, all: Held[], settings: Settings, team: Member[] = everyone) {
  let now = all;
  for (const self of all) {
    if (self.state.stage !== "assistant" || !self.state.triage || !redFlagged(viewOf(self, now, team[0], settings, team).rules)) continue;
    const state = await handOn(ws, self, now, settings, team, { known: false });
    now = now.map((h) => (h.submission.id === self.submission.id ? { ...h, state } : h));
  }
}

/** Someone is away or has left, so colleagues take their open files. */
export async function shareOut(ws: string, all: Held[], from: Member, by: Person, team: Member[]) {
  let now = all;
  let moved = 0;
  for (const { submission, state } of all.filter((h) => h.state.assignee === from.id && h.state.stage !== "closed" && h.state.stage !== "broker")) {
    const to = freest(from.role, staff(defaults, team), now, from.id);
    // With no colleague in the role it stays. A higher role gets it only when its rules say so.
    if (!to || to.role !== from.role || to.away) break;
    await changeCase(ws, submission.id, async () => {
      const latest = await getState(ws, submission.id);
      if (latest.assignee !== from.id || latest.stage !== state.stage) return;
      const next = { ...latest, assignee: to.id };
      await saveState(ws, next);
      await addEvent(ws, submission, { who: by.name, role: roleTitle[by.role], what: `Moved from ${from.name} to ${to.name}`, detail: { person: whoGotIt(to, team, now) } });
      now = now.map((h) => (h.submission.id === submission.id ? { ...h, state: next } : h));
      moved++;
    });
  }
  return moved;
}

const snapshot = (facts: ReturnType<typeof viewOf>["facts"]) => facts.map((f) => ({ fact: fields[f.field].label, location: f.location, value: f.value, source: f.by ? `corrected by ${f.by}` : `${f.doc}: "${f.quote}"`, foundInDocument: f.by ? null : f.found }));

export function canAddReply(state: CaseState) {
  if (state.stage !== "broker") throw new ActionError("This submission isn't waiting for the broker.");
}
/** Takes in what the broker sent back. The agents start again with every document. */
export async function addReply(ws: string, { submission: sub, state }: Held, docs: Doc[]) {
  canAddReply(state);
  const at = new Date().toISOString();
  await saveState(ws, { ...state, stage: "assistant", assignee: undefined, handover: undefined, replies: [...state.replies, ...docs], reader: undefined, checker: undefined, triage: undefined, settled: undefined, stale: false, repliedAt: at, letters: [...(state.letters ?? []), { at, from: "broker", by: sub.broker.name, docs: docs.map((d) => d.id) }] });
  await addEvent(ws, sub, { who: `${sub.broker.name}, ${sub.broker.firm}`, role: "broker", what: "Sent a reply", detail: { documents: docs.map((d) => ({ name: d.fileName, sha256: d.sha256 })) } });
}

/** The broker says a decline is wrong. Dana: any exception goes up, so someone senior looks again. */
export async function disagree(ws: string, self: Held, all: Held[], text: string, settings: Settings, team: Member[] = everyone) {
  const { submission: sub, state } = self;
  if (state.stage !== "closed" || state.final?.decision !== "decline") throw new ActionError("Only a declined submission can get a second look.");
  const to = viewOf(self, all, team[0], settings, team).to.again;
  const { final, ...rest } = state;
  const at = new Date().toISOString();
  await saveState(ws, { ...rest, stage: to.role as CaseState["stage"], assignee: to.id, flagged: false, ...(state.policy && { policy: { ...state.policy, status: "Draft" as const } }), letters: [...(state.letters ?? []), { at, from: "broker", by: sub.broker.name, body: text }], dispute: { text, at, earlier: final }, handover: { reason: text, by: sub.broker.name, at, back: false } });
  await addEvent(ws, sub, { who: `${sub.broker.name}, ${sub.broker.firm}`, role: "broker", what: `Asked for a second look, sent to ${to.name}`, detail: { message: text, earlierDecision: final } });
}

/** Why a person can't be asked now, in words for the broker. Nothing when they can. */
export const whyNotAsk = (state: CaseState) =>
  state.stage === "broker" ? "" : state.stage === "closed" ? "This one is decided. Reply to our last message and tell us what we missed." : state.assignee || (state.stage !== "arrived" && state.stage !== "assistant") ? "A person has your files already." : "We're still going through your files. Try again in a few minutes.";

/** The broker says an automatic question is wrong, for example because the answer is in the files. A person looks, and the agents don't run again. */
export async function askPerson(ws: string, self: Held, all: Held[], text: string, settings: Settings, team: Member[] = everyone) {
  const { submission: sub, state } = self;
  const not = whyNotAsk(state);
  if (not) throw new ActionError(not);
  const view = viewOf(self, all, team[0], settings, team);
  const to = view.to.assistant;
  const at = new Date().toISOString();
  const reason = text || "They say that the answer is in the files already.";
  await saveState(ws, { ...state, stage: "assistant", assignee: to.id, letters: [...(state.letters ?? []), { at, from: "broker", by: sub.broker.name, body: reason }], handover: { reason, by: sub.broker.name, at, back: true, check: true } });
  await addEvent(ws, sub, { who: `${sub.broker.name}, ${sub.broker.firm}`, role: "broker", what: `Asked for a person to check, given to ${to.name}`, detail: { message: text || null, person: whyAssistant(view, team, all) } });
}
