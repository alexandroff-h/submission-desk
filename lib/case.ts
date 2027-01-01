import { staff, type Person } from "../config/client";
import type { Outcome, Settings } from "../config/guide";
import { anchorsOf, confidenceIn, draftDecline, openIssues, outcomeOf, routeTo, secondLook, suggestedBy, type Anchor, type Confidence } from "./advice";
import { agentMode, docsOf } from "./agents";
import { current, find } from "./facts";
import { findDuplicates, identity, type Held } from "./policy-system";
import { checkRules, redFlagged } from "./rules";
import { getSettings, loadAll } from "./store";
import type { CaseState, CheckedFact, Issue, RuleCheck, Submission } from "./types";

/** Everything a screen needs about one submission. */
export type CaseView = {
  submission: Submission;
  state: CaseState;
  /** Facts in force: what the reader found, with people's corrections applied. */
  facts: CheckedFact[];
  /** Readings that a correction or a reply replaced. */
  replaced: CheckedFact[];
  rules: RuleCheck | null;
  totalValue: number;
  /** What the agents suggest, with what people have settled since. */
  suggested: Outcome | null;
  /** The next step the file needs now: the suggestion, or the rules when they are stricter. */
  outcome: Outcome | null;
  /** A red flag waits for one press to confirm it. Not when a colleague has questioned it. */
  flagged: boolean;
  /** The questions that nobody has settled yet. */
  open: Issue[];
  /** The same business from other brokers. */
  twins: { id: string; firm: string; broker: string; total: string; /** This one's broker was named over it. */ settled: boolean; /** Its broker was named over this one. */ named?: { by: string }; quoted: boolean }[];
  confidence: Confidence | null;
  anchors: Anchor[];
  /** Who may decide it under the rules, and why. */
  route: { person: Person; why: string } | null;
  declineMessage: string;
  settings: Settings;
  person: Person;
  mode: "live" | "recorded";
};

/** One press is enough only while the agents agree with the rule, have read the word, and a quick look is enough. */
export const canPress = (state: CaseState, rules: RuleCheck | null, confidence: Confidence | null) => redFlagged(rules) && !rules?.unread && state.triage?.recommendation === "decline" && confidence?.level === "quick";

export function viewOf(self: Held, all: Held[], person: Person, settings: Settings): CaseView {
  const facts = current(self.state.reader?.facts ?? [], self.state.corrections);
  const twins = self.state.reader ? findDuplicates(all, self) : [];
  const over = self.state.brokerNamed?.over ?? [];
  const rules = self.state.reader ? checkRules(facts, docsOf(self), twins.filter((t) => !over.includes(t.id)), self.submission.received, settings, self.state.triage, self.state.waived) : null;
  const totalValue = rules?.total ?? 0;
  const confidence = rules && confidenceIn(self.state, facts, rules, settings, docsOf(self).filter((d) => d.scanned).length);
  return {
    submission: self.submission,
    state: self.state,
    facts,
    replaced: (self.state.reader?.facts ?? []).filter((f) => !facts.includes(f)),
    rules,
    totalValue,
    suggested: rules && suggestedBy(self.state, rules),
    outcome: rules && outcomeOf(self.state, rules),
    flagged: Boolean(self.state.flagged && !self.state.final && !self.state.handover && canPress(self.state, rules, confidence)),
    open: rules ? openIssues(self.state, rules) : [],
    twins: twins.map((s) => {
      const held = all.find((h) => h.submission.id === s.id)!;
      const read = find(current(held.state.reader?.facts ?? [], held.state.corrections), "total_value").at(-1)?.value;
      return { id: s.id, firm: s.broker.firm, broker: s.broker.name, total: read ?? s.docs.map((d) => d.text.match(/^Total insured value[ |:]+(.+)$/im)?.[1]).find(Boolean) ?? "Not read yet", settled: over.includes(s.id), named: held.state.brokerNamed?.over?.includes(self.submission.id) ? { by: held.state.brokerNamed.by } : undefined, quoted: held.state.final?.decision === "quote" };
    }),
    confidence,
    anchors: rules ? anchorsOf(facts, rules, settings, self.state.triage?.recommendation) : [],
    route: rules && (self.state.dispute ? { person: secondLook(self.state.dispute.earlier.by, totalValue, settings), why: "The broker asked for a second look at the decline" } : routeTo(rules, totalValue, settings)),
    declineMessage: draftDecline(self.submission, identity(self).name, rules),
    settings,
    person: staff(settings).find((p) => p.id === person.id)!,
    mode: agentMode(),
  };
}

export async function loadCase(ws: string, id: string) {
  const [all, { settings }] = await Promise.all([loadAll(ws), getSettings(ws)]);
  return { all, settings, self: all.find((h) => h.submission.id === id) };
}
