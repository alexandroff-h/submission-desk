import { nextRole, roleTitle, staff, team as everyone, type Member, type Person, type Role } from "../config/client";
import type { Outcome, Settings } from "../config/guide";
import { anchorsOf, confidenceIn, draftDecline, openIssues, outcomeOf, routeTo, secondLook, suggestedBy, type Anchor, type Confidence } from "./advice";
import { agentMode, docsOf } from "./agents";
import { current, find } from "./facts";
import { findDuplicates, identity, type Held } from "./policy-system";
import { checkRules, redFlagged } from "./rules";
import { getSettings, loadAll } from "./store";
import { freest, holderOf, isTheirs } from "./team";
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
  route: { role: Role; person: Person; why: string } | null;
  /** Who has the file now. Nobody when it's with a whole role, and never while the broker has to answer. */
  holder: Person | null;
  /** This person has the next step. */
  mine: boolean;
  /** Who would get it: to check again, when someone refers it, and when the broker disputes the decline. */
  to: { assistant: Person; up: Person | null; again: Person };
  /** The business's name, for the drafts. Empty when nothing gives one. */
  insured: string;
  declineMessage: string;
  settings: Settings;
  person: Person;
  mode: "live" | "recorded";
};

/** One press is enough only while the agents agree with the rule, have read the word, and a quick look is enough. */
export const canPress = (state: CaseState, rules: RuleCheck | null, confidence: Confidence | null) => redFlagged(rules) && !rules?.unread && state.triage?.recommendation === "decline" && confidence?.level === "quick";

export function viewOf(self: Held, all: Held[], person: Member, settings: Settings, members: Member[] = everyone): CaseView {
  const team = staff(settings, members);
  const me = team.find((p) => p.id === person.id) ?? { ...team[0], ...person };
  const held = holderOf(self.state, team) ?? null;
  // A file that is already with the right role stays with the person who has it.
  const give = (role: Role) => (held?.role === role ? held : (freest(role, team, all.filter((h) => h.submission.id !== self.submission.id)) ?? team.at(-1)!));
  const facts = current(self.state.reader?.facts ?? [], self.state.corrections);
  const twins = self.state.reader ? findDuplicates(all, self) : [];
  const over = self.state.brokerNamed?.over ?? [];
  const rules = self.state.reader ? checkRules(facts, docsOf(self), twins.filter((t) => !over.includes(t.id)), self.submission.received, settings, self.state.triage, self.state.waived, self.state.settled) : null;
  const totalValue = rules?.total ?? 0;
  const confidence = rules && confidenceIn(self.state, facts, rules, settings, docsOf(self));
  // Two brokers sent the same business. One assistant sorts out both files.
  const other = twins.map((t) => holderOf(all.find((h) => h.submission.id === t.id)!.state, team)).find((p) => p?.role === "assistant" && !p.away);
  const way = rules && (self.state.dispute ? { role: secondLook(self.state.dispute.earlier, totalValue, settings, team), why: "The broker asked for a second look at the decline" } : routeTo(rules, totalValue, settings));
  const sent = way && give(way.role);
  // With everyone in the role away, it goes up. Then the rule alone doesn't explain it.
  const away = way && sent!.role !== way.role ? `. Every ${roleTitle[way.role]} is away, so it goes to ${sent!.role === "chief" ? "the" : "a"} ${roleTitle[sent!.role]}` : "";
  const above = nextRole(me.role, totalValue, settings);
  const insured = identity(self).name;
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
    route: way && { role: way.role, why: way.why + away, person: sent! },
    holder: held,
    mine: self.state.stage !== "broker" && isTheirs(self.state, me, team),
    to: { assistant: held?.role === "assistant" ? held : (other ?? give("assistant")), up: above ? give(above) : null, again: give(secondLook(self.state.final ?? { by: "", role: "underwriter" }, totalValue, settings, team)) },
    insured,
    declineMessage: draftDecline(self.submission, insured, rules),
    settings,
    person: me,
    mode: agentMode(),
  };
}

export async function loadCase(ws: string, id: string) {
  const [all, { settings, team }] = await Promise.all([loadAll(ws), getSettings(ws)]);
  return { all, settings, team, self: all.find((h) => h.submission.id === id) };
}
