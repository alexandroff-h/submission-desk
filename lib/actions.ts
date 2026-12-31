import { z } from "zod";
import { nextUp, people, roleTitle, type Person } from "../config/client";
import type { Settings } from "../config/guide";
import { draftQuote, flagReason, secondLook, whyNoQuote } from "./advice";
import { docsOf } from "./agents";
import { viewOf } from "./case";
import { find, readTyped } from "./facts";
import { outcomeLabel } from "./format";
import { createSubmission, declineSubmission, requestQuote, toPolicySystem, type Held } from "./policy-system";
import { isSofter, redFlagged } from "./rules";
import { addEvent, nextEntryNumber, saveState } from "./store";
import { fieldNames, fields, holder, type CaseState, type Doc } from "./types";
import { versionOf } from "./version";

/** An error whose message is meant for the person on screen. */
export class ActionError extends Error {}

const reason = z.string().trim().min(8, "Write a reason of at least a few words. It goes into the record.").max(1000, "Keep the reason under 1,000 characters.");
export const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("correct"), field: z.enum(fieldNames), location: z.string().max(80).nullable(), value: z.string().trim().min(1, "Type the correct value.").max(200) }),
  z.object({ type: z.literal("undo"), field: z.enum(fieldNames), location: z.string().max(80).nullable() }),
  z.object({ type: z.literal("ask"), subject: z.string().trim().min(3, "Add a subject.").max(200), body: z.string().trim().min(20, "The message is too short. Say what you need from the broker.").max(5000) }),
  z.object({ type: z.literal("named") }),
  z.object({ type: z.literal("pass") }),
  z.object({
    type: z.literal("decide"),
    decision: z.enum(["quote", "decline", "refer", "return"], "Choose what happens next."),
    reason,
    premium: z.number("Type the yearly premium.").positive("Type the yearly premium.").max(100_000_000).optional(),
    deductible: z.number().min(0).max(100_000_000).nullable().optional(),
    message: z.string().trim().max(5000).optional(),
  }),
  z.object({ type: z.literal("dispute"), text: z.string().trim().min(8, "Paste what the broker wrote.").max(5000) }),
]);
export type Action = z.infer<typeof Action>;

/** Makes one change by a person, after checking that the file is theirs to change. Every change is written to the record. */
export async function act(ws: string, self: Held, all: Held[], person: Person, action: Action, settings: Settings, fromList = false) {
  const { submission: sub, state } = self;
  if (action.type === "dispute") return dispute(ws, self, all, person, action.text, settings);
  if (holder[state.stage] !== person.role) throw new ActionError(state.stage === "closed" ? "This submission is already decided." : `This submission is with the ${roleTitle[holder[state.stage]!]} now.`);
  const view = viewOf(self, all, person, settings);
  person = view.person;
  const payload = toPolicySystem(self, view.facts);
  const at = new Date().toISOString();
  const save = async (next: CaseState, what: string, detail: unknown) => {
    await saveState(ws, next);
    await addEvent(ws, sub, { who: person.name, role: roleTitle[person.role], what, detail });
  };
  const same = (f: { field: string; location: string | null }, a: { field: string; location: string | null }) => f.field === a.field && (f.location ?? "") === (a.location ?? "");

  switch (action.type) {
    case "correct": {
      if (!state.reader) throw new ActionError("Wait until the documents are read.");
      const before = find(view.facts, action.field, action.location).map((f) => f.value);
      const typed = readTyped(action.field, action.value);
      if (typeof typed === "string") throw new ActionError(typed);
      const fact = { field: action.field, location: action.location, ...typed, doc: "", quote: "", found: true, by: person.name, round: state.replies.length };
      return save({ ...state, corrections: [...state.corrections.filter((c) => !same(c, action)), fact], stale: true }, `Corrected ${fields[action.field].label.toLowerCase()}${action.location ? ` for ${action.location}` : ""}`, { before, after: typed.value });
    }
    case "undo": {
      const corrections = state.corrections.filter((c) => !same(c, action));
      return save({ ...state, corrections, stale: true }, `Undid the correction of ${fields[action.field].label.toLowerCase()}${action.location ? ` for ${action.location}` : ""}`, null);
    }
    case "named": {
      if (view.twins.every((t) => t.settled)) throw new ActionError("No other broker's submission is open here.");
      const quoted = view.twins.find((t) => t.quoted);
      if (quoted) throw new ActionError(`${quoted.firm} already has a quote for this business, so nobody can quote it here too.`);
      // The insured can change their mind. Then the other file gets its question back.
      for (const t of view.twins.filter((t) => t.named)) {
        const other = all.find((h) => h.submission.id === t.id)!;
        await saveState(ws, { ...other.state, brokerNamed: undefined, stale: true });
        await addEvent(ws, other.submission, { who: person.name, role: roleTitle[person.role], what: `Reopened the broker question: the insured named ${sub.broker.firm}`, detail: null });
      }
      return save({ ...state, brokerNamed: { by: person.name, at, over: view.twins.map((t) => t.id) }, stale: true }, `Settled the broker: the insured named ${sub.broker.firm}`, { otherBrokers: view.twins.map((t) => t.firm) });
    }
    case "ask": {
      if (state.stage !== "assistant") throw new ActionError("This submission isn't ready for a mail to the broker.");
      const edited = action.body !== state.checker?.email?.body || action.subject !== state.checker?.email?.subject;
      const asked = { subject: action.subject, body: action.body, by: person.name, at };
      return save({ ...state, stage: "broker", asked, handover: undefined, firstResponseAt: state.firstResponseAt ?? at }, "Approved the mail to the broker", { ...asked, changedByPerson: edited });
    }
    case "pass": {
      if (!state.triage) throw new ActionError("Wait until the agents finish.");
      const { person: to, why } = view.route!;
      const policy = state.policy ?? createSubmission(await nextEntryNumber(ws), payload);
      return save({ ...state, stage: to.role as CaseState["stage"], policy, handover: undefined, flagged: false }, `Passed to ${to.name}`, { route: why, rulesVersion: versionOf(settings), policySystem: policy, sent: payload, facts: snapshot(view.facts), openQuestions: view.open.map((i) => i.title) });
    }
    case "decide": {
      const basis = { reason: action.reason, agentSuggestion: state.triage?.recommendation, confidence: view.confidence, guideCheck: view.rules, rulesVersion: versionOf(settings), rules: settings, agentVersion: state.triage?.run.version, facts: snapshot(view.facts), documents: docsOf(self).map((d) => ({ name: d.fileName, sha256: d.sha256 })) };
      if (action.decision === "return") return save({ ...state, stage: "assistant", handover: { reason: action.reason, by: person.name, at, back: true } }, "Sent back to the assistant", { reason: action.reason });
      if (action.decision === "refer") {
        const to = nextUp(person, view.totalValue, settings);
        if (!to) throw new ActionError("Nobody has higher authority than you. Quote, decline or send it back.");
        return save({ ...state, stage: to.role as "senior" | "chief", handover: { reason: action.reason, by: person.name, at, back: false } }, `Referred to ${to.name}`, basis);
      }
      const stop = action.decision === "quote" ? whyNoQuote(person, view.rules, view.outcome) : "";
      if (stop) throw new ActionError(stop);
      const against = action.decision !== state.triage?.recommendation || (view.rules && isSofter(action.decision, view.rules.floor));
      const entry = state.policy ?? createSubmission(await nextEntryNumber(ws), payload);
      const quote = action.decision === "quote" ? { premium: action.premium ?? 0, deductible: action.deductible ?? null, conditions: draftQuote(view.facts).conditions } : undefined;
      if (quote && !quote.premium) throw new ActionError("Type the yearly premium. The desk never sets a price.");
      const policy = quote ? requestQuote(entry, payload) : declineSubmission(entry);
      if (quote && policy.status !== "Quoted") throw new ActionError(`The policy system can't quote this yet. ${policy.errors.join(" ")}`);
      const message = action.decision === "decline" ? action.message || view.declineMessage : undefined;
      const filledIn = action.decision === "decline" && redFlagged(view.rules) && action.reason === flagReason(view.rules);
      const final = { decision: action.decision, reason: action.reason, by: person.name, at, ...(filledIn && { filledIn }), ...(quote && { quote }), ...(message && { message }) };
      return save({ ...state, stage: "closed", final, policy, firstResponseAt: state.firstResponseAt ?? at }, `Decided: ${outcomeLabel[action.decision].toLowerCase()}`, { ...basis, reasonFilledIn: filledIn, confirmedFromList: fromList || undefined, authority: person.authority, quote, declineMessage: message, policySystem: policy, differsFromSuggestionOrGuide: Boolean(against) });
    }
  }
}

/** The broker says a decline is wrong. Dana: any exception goes up, so someone senior looks again. */
async function dispute(ws: string, self: Held, all: Held[], person: Person, text: string, settings: Settings) {
  const { submission: sub, state } = self;
  if (state.stage !== "closed" || state.final?.decision !== "decline") throw new ActionError("Only a declined submission can get a second look.");
  if (person.role !== "assistant") throw new ActionError("An assistant adds the broker's message.");
  const to = secondLook(state.final.by, viewOf(self, all, person, settings).totalValue, settings);
  const { final, ...rest } = state;
  await saveState(ws, { ...rest, stage: to.role as CaseState["stage"], flagged: false, ...(state.policy && { policy: { ...state.policy, status: "Draft" as const } }), dispute: { text, at: new Date().toISOString(), earlier: final }, handover: { reason: text, by: sub.broker.name, at: new Date().toISOString(), back: false } });
  await addEvent(ws, sub, { who: person.name, role: roleTitle[person.role], what: `Broker asked for a second look, sent to ${to.name}`, detail: { message: text, earlierDecision: final } });
}

/** A red flag needs no assistant: the file goes straight to an underwriter, who confirms the decline. */
export async function routeFlagged(ws: string, self: Held, all: Held[], settings: Settings) {
  const view = viewOf(self, all, people[0], settings);
  if (self.state.stage !== "assistant" || self.state.dispute || self.state.triage?.recommendation !== "decline" || view.confidence?.level !== "quick" || !view.rules) return self.state;
  const flag = view.rules.hits.filter((h) => h.outcome === "decline").map((h) => h.text);
  if (!flag.length) return self.state;
  const next: CaseState = { ...self.state, stage: "underwriter", flagged: true };
  await saveState(ws, next);
  await addEvent(ws, self.submission, { who: "Red flag", role: "rule", what: `Sent to ${view.route!.person.name} to confirm a decline`, detail: { reason: flag.join(" "), confidence: view.confidence, rulesVersion: versionOf(settings) } });
  return next;
}

/** A changed rule can put a red flag on a file that was already prepared. It goes to an underwriter too, who opens it, because the agents hadn't suggested a decline. */
export async function routeNewFlags(ws: string, all: Held[], settings: Settings) {
  for (const self of all) {
    const { state, submission } = self;
    if (state.stage !== "assistant" || !state.triage || state.dispute || state.handover) continue;
    const view = viewOf(self, all, people[0], settings);
    if (!redFlagged(view.rules)) continue;
    await saveState(ws, { ...state, stage: view.route!.person.role as CaseState["stage"] });
    await addEvent(ws, submission, { who: "Red flag", role: "rule", what: `A changed rule sent it to ${view.route!.person.name}`, detail: { reason: view.rules!.hits.filter((h) => h.outcome === "decline").map((h) => h.text).join(" "), rulesVersion: versionOf(settings) } });
  }
}

const snapshot = (facts: ReturnType<typeof viewOf>["facts"]) => facts.map((f) => ({ fact: fields[f.field].label, location: f.location, value: f.value, source: f.by ? `corrected by ${f.by}` : `${f.doc}: "${f.quote}"`, foundInDocument: f.by ? null : f.found }));

/** Adds what the broker sent back. The agents start again with every document. */
export async function addReply(ws: string, { submission: sub, state }: Held, person: Person, docs: Doc[]) {
  if (state.stage !== "broker" || person.role !== "assistant") throw new ActionError("This submission isn't waiting for the broker.");
  await saveState(ws, { ...state, stage: "assistant", replies: [...state.replies, ...docs], reader: undefined, checker: undefined, triage: undefined, stale: false });
  await addEvent(ws, sub, { who: person.name, role: roleTitle[person.role], what: "Added the broker's reply", detail: { documents: docs.map((d) => ({ name: d.fileName, sha256: d.sha256 })) } });
}
