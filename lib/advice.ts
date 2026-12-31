import { nextUp, people, staff, type Person } from "../config/client";
import { stateNames, type Outcome, type Settings } from "../config/guide";
import { current, find, freeText, locationsOf, num, stateOf } from "./facts";
import { money } from "./format";
import { isSofter, mustRefer, openRules, redFlagged } from "./rules";
import { fields, type CaseState, type CheckedFact, type Field, type Issue, type RuleCheck, type Submission } from "./types";

/* ---------- where the file stands now ---------- */

/** The agents' suggestion, until a person settles something. After that the rule check, which reads the newest values, can move it. */
export function suggestedBy(state: CaseState, rules: RuleCheck): Outcome | null {
  const says = state.triage?.recommendation;
  if (!says) return null;
  if (!state.stale && !state.brokerNamed && !state.settled?.length) return says;
  if (says === "ask" && openIssues(state, rules).length) return says;
  return says === "ask" || isSofter(says, rules.floor) ? rules.floor : says;
}

/** What the file needs now. The rules win when they are stricter than the agents, and an open question comes before a quote or a referral. */
export function outcomeOf(state: CaseState, rules: RuleCheck): Outcome | null {
  const says = suggestedBy(state, rules);
  const strict = says && isSofter(says, rules.floor) ? rules.floor : says;
  return strict && isSofter(strict, "ask") && openIssues(state, rules).length ? "ask" : strict;
}

const at = (a: string | null, b: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** The facts a question is about: one for each town when it names none. */
export function targetsOf(issue: Issue, state: CaseState): { field: Field; location: string | null }[] {
  const towns = locationsOf(current(state.reader?.facts ?? [], state.corrections));
  const named = issue.location?.toLowerCase();
  const town = named && (towns.find((t) => t.toLowerCase() === named) ?? towns.find((t) => named.includes(t.toLowerCase())) ?? issue.location);
  return issue.fields.flatMap((field) => (fields[field].per === "submission" ? [null] : town ? [town] : towns).map((location) => ({ field, location })));
}

/** True when the rules themselves need the answer. Then only a value or a document closes the question. */
export const rulesNeed = (issue: Issue, state: CaseState, rules: RuleCheck) =>
  openRules(rules).some((h) => (issue.kind === "duplicate" ? h.id === "K4" : targetsOf(issue, state).some((t) => h.on?.some((x) => x.field === t.field && at(x.location, t.location)))));

/**
 * The questions still open: the checker's, without those a person has settled,
 * and any that only the rule check found, for example after a rule changed or
 * when another broker's submission came later.
 */
export function openIssues(state: CaseState, rules: RuleCheck): Issue[] {
  if (!state.checker) return [];
  const asks = openRules(rules);
  const twice = asks.some((h) => h.id === "K4");
  // The code can't compare wording, so a question about it closes when every town has an answer. For the rest the rule check says when it's enough.
  const typed = (i: Issue) => {
    const has = (t: { field: Field; location: string | null }) => state.corrections.some((c) => c.field === t.field && at(c.location, t.location));
    const targets = targetsOf(i, state);
    return i.fields.some((f) => { const mine = targets.filter((t) => t.field === f); return mine.some(has) && ((i.kind !== "missing" && freeText.has(f)) ? mine.every(has) : true); });
  };
  const said = (i: Issue) => state.settled?.some((s) => s.title === i.title);
  const settled = (i: Issue) => (i.kind === "duplicate" ? !twice : (typed(i) || said(i)) && !rulesNeed(i, state, rules));
  const open = state.checker.issues.filter((i) => !settled(i));
  const covered = (x: { field: Field; location: string | null }) => open.some((i) => targetsOf(i, state).some((t) => t.field === x.field && at(t.location, x.location)));
  for (const h of asks) {
    if (h.id === "K4" && !open.some((i) => i.kind === "duplicate")) open.push({ kind: "duplicate", fields: ["insured_name"], location: null, title: "Another broker sent the same business", detail: "Only the insured can say who acts for them, in a letter." });
    if (h.id === "K1" && !h.on!.some(covered)) open.push({ kind: "missing", fields: h.on!.map((x) => x.field), location: null, title: h.text.replace(/\.$/, ""), detail: "The rules need a recent one before anyone quotes." });
    if (h.id === "K2" || h.id === "K3")
      for (const x of h.on!.filter((x) => !covered(x))) {
        const what = fields[x.field].label + (x.location ? ` for ${x.location}` : "");
        open.push(h.id === "K2" ? { kind: "missing", fields: [x.field], location: x.location, title: `Missing: ${what.charAt(0).toLowerCase()}${what.slice(1)}`, detail: "The rules can't be checked without it." } : { kind: "conflict", fields: [x.field], location: x.location, title: `${what}: two different answers`, detail: "Ask the broker which is right, or type it if you know." });
      }
  }
  return open;
}

/** The red flag as the reason for a decline. An underwriter confirms it or writes their own. */
export const flagReason = (rules: RuleCheck | null) => `Red flag confirmed. ${rules?.hits.find((h) => h.outcome === "decline")?.text ?? ""}`.trim();

/** A question in words for the broker, for one that the agents' message doesn't have. */
export function askBroker(issue: Issue, s: Settings): string {
  const what = issue.fields.map((f) => fields[f].label.toLowerCase()).join(" and ") + (issue.location ? ` for ${issue.location}` : "");
  if (issue.kind === "duplicate") return "Another broker has sent us this business too. Could you send a letter from the insured that names who acts for them?";
  if (issue.fields.includes("claims_issued") || issue.fields.includes("claims_count")) return `Could you send five years of claims history, issued in the last ${s.claimsHistoryDays} days?`;
  return issue.kind === "missing" ? `Could you send us the ${what}?` : `The documents give different answers on the ${what}. Which one is right?`;
}

/** Why this person can't quote the file now, or nothing. The screen and the server use the same answer. */
export function whyNoQuote({ person, rules, outcome, open, state }: { person: Person; rules: RuleCheck | null; outcome: Outcome | null; open: Issue[]; state: CaseState }): string {
  if (!state.checker || !state.triage) return "The agents haven't finished with this file, so nobody can quote it yet.";
  const total = rules?.total ?? 0;
  if (total > person.authority) return `${money(total)} is above your ${money(person.authority)} limit, so you can't quote it.`;
  if (person.role === "underwriter" && mustRefer(rules)) return `The rules send this one higher, so you can't quote it. ${rules!.hits.filter((h) => h.outcome !== "ask").map((h) => h.text).join(" ")}`;
  if (person.role === "underwriter" && outcome === "decline") return "The agents say this business isn't on the list. Quoting it is an exception, so refer it.";
  const asks = openRules(rules);
  const rest = open.filter((i) => !rulesNeed(i, state, rules!)).map((i) => `${i.title.replace(/\.$/, "")}.`);
  return asks.length || open.length ? `Nobody can quote this while a question is open. ${[...asks.map((h) => h.text), ...rest].join(" ")}` : "";
}

/* ---------- how sure ---------- */

export type Confidence = { score: number; level: "quick" | "check" | "read"; reasons: string[] };
export const levelText: Record<Confidence["level"], string> = { quick: "A quick look is enough", check: "Check the key facts", read: "Read the whole file" };

/**
 * How far the suggestion is backed by something other than the agent. It is
 * worked out from checks that anyone can repeat. We don't ask the model how sure
 * it is, because a model can be sure and wrong. The weights are our guess and
 * have to be tuned on files the client has already decided.
 */
export function confidenceIn(state: CaseState, facts: CheckedFact[], rules: RuleCheck, s: Settings): Confidence | null {
  if (!state.triage || !state.checker) return null;
  const says = suggestedBy(state, rules)!;
  const reasons: string[] = [];
  let score = 97;
  const minus = (n: number, why: string) => ((score -= n), reasons.push(why));
  const unfound = facts.filter((f) => !f.found).length;
  const vague = openIssues(state, rules).filter((i) => i.kind === "unclear").length;
  if (says === "decline" && !redFlagged(rules)) minus(32, "No red flag matches. The agent judged on its own that this isn't something you insure.");
  else if (says !== rules.floor) minus(isSofter(says, rules.floor) ? 45 : 25, "The rule check, which uses no AI, came to a different answer.");
  if (says === "quote") minus(6, "Only the agent judged that the industry fits.");
  if (unfound) minus(Math.min(40, unfound * 10), `${unfound} ${unfound === 1 ? "value was" : "values were"} not found in the documents.`);
  if (vague && says !== "decline") minus(vague * 8, "A document is vague on something.");
  if (state.stale) minus(15, "A value was corrected after the agents finished.");
  if (state.settled?.length) minus(5, "A person settled a question without a document.");
  if (state.dispute) minus(30, "The broker says the first decline was wrong.");
  if (!reasons.length) reasons.push("The rule check agrees, and every quote was found in the documents.");
  score = Math.max(5, score);
  // Being sure isn't the same as being safe: a file that can end in a quote always gets its key facts checked.
  const risky = says === "quote" || says === "refer";
  if (risky && score >= s.quickAt) reasons.push("It can end in a quote, so the key facts always need a check.");
  return { score, level: score < s.readAt ? "read" : score < s.quickAt || risky ? "check" : "quick", reasons };
}

/* ---------- the few facts that decide it ---------- */

/** stops: it keeps the file from a plain quote. asks: only the broker can settle it, so the questions already show it. */
export type Anchor = { label: string; fact?: CheckedFact; value: string; note: string; stops: boolean; asks?: boolean };

export function anchorsOf(facts: CheckedFact[], rules: RuleCheck, s: Settings, says?: Outcome): Anchor[] {
  const hit = (...ids: string[]) => rules.hits.filter((h) => ids.includes(h.id));
  const one = (f: Parameters<typeof find>[1]) => find(facts, f).at(-1);
  const locations = locationsOf(facts);
  const total = one("total_value");
  const value = rules.total;
  const more = value > (num(total?.normalized) ?? 0);
  const operations = find(facts, "operations").at(-1);
  const flags = hit("D1");
  const states = [...new Set(locations.flatMap((l) => find(facts, "address", l).map((f) => stateOf(f.value) ?? "")).filter(Boolean))];
  const years = locations.flatMap((l) => find(facts, "year_built", l)).sort((a, b) => Number(a.normalized) - Number(b.normalized));
  const dry = locations.flatMap((l) => find(facts, "sprinklers", l)).filter((f) => f.normalized !== "yes");
  const claims = one("claims_count");
  const paid = one("claims_total");
  const history = hit("K1")[0];
  const missing = hit("K2")[0];
  const clash = hit("K3")[0];
  const place = flags.find((h) => / is in /.test(h.text));
  const flag = flags.find((h) => h !== place);
  const out: Anchor[] = [
    { label: "Business", fact: operations, value: operations?.value ?? "Missing", note: flag?.text ?? (says === "decline" && !flags.length ? "No listed industry matches" : "No red flags"), stops: Boolean(flag) || (says === "decline" && !flags.length) },
    { label: "Where", fact: locations.length ? find(facts, "address", locations[0])[0] : undefined, value: `${locations.length} ${locations.length === 1 ? "location" : "locations"} in ${states.map((c) => stateNames[c] ?? c).join(", ") || "an unknown state"}`, note: place?.text ?? (states.length ? "On your list of states" : "The address names no state"), stops: Boolean(place) },
    { label: "Total insured value", fact: total, value: total?.value ?? "Missing", note: (more ? `The locations add up to ${money(value)}. ` : "") + (value > s.seniorAuthority ? `Above a senior's ${money(s.seniorAuthority)}` : value > s.underwriterAuthority ? `Above an underwriter's ${money(s.underwriterAuthority)}` : `Within an underwriter's ${money(s.underwriterAuthority)}`), stops: value > s.underwriterAuthority },
    { label: "Claims in five years", fact: claims, value: claims ? `${num(claims.normalized) === 0 ? "None" : `${claims.value} ${claims.normalized === "1" ? "claim" : "claims"}`}${paid && num(paid.normalized) ? `, ${paid.value} paid` : ""}` : "Missing", note: history?.text ?? hit("R4")[0]?.text ?? "History is recent enough", stops: Boolean(history ?? hit("R4")[0]), asks: Boolean(history) },
    { label: "Buildings", fact: dry[0] ?? years[0], value: `${years[0] ? `Oldest from ${years[0].value}` : "No year built"}, ${dry.length ? "not all with sprinklers" : "all with sprinklers"}`, note: clash?.text ?? missing?.text ?? hit("R2", "R3")[0]?.text ?? "Nothing missing, nothing in conflict", stops: Boolean(clash ?? missing ?? hit("R2", "R3")[0]), asks: Boolean(clash ?? missing) },
  ];
  const liability = hit("R5")[0];
  const twice = hit("K4")[0];
  if (twice) out.push({ label: "Broker", value: "Two brokers", note: twice.text, stops: true, asks: true });
  if (liability) out.push({ label: "Liability limit", fact: one("liability_limit"), value: one("liability_limit")?.value ?? "", note: liability.text, stops: true });
  return out;
}

/* ---------- who decides ---------- */

/** The first person who may decide this file under the rules. A decline needs no higher authority, so it starts with an underwriter. */
export function routeTo(rules: RuleCheck, totalValue: number, s: Settings): { person: Person; why: string } {
  const [, underwriter] = staff(s);
  if (redFlagged(rules)) return { person: underwriter, why: "It has a red flag, and an underwriter can decline it" };
  if (totalValue <= underwriter.authority && !mustRefer(rules)) return { person: underwriter, why: `It's within the ${money(underwriter.authority)} limit and no rule sends it higher` };
  const person = nextUp(underwriter, totalValue, s)!;
  const rule = rules.hits.find((h) => h.outcome === "refer" && h.id !== "R1" && h.id !== "R6");
  return { person, why: totalValue > underwriter.authority ? `${money(totalValue)} is above the ${money(totalValue > s.seniorAuthority ? s.seniorAuthority : underwriter.authority)} limit` : (rule?.text ?? "A rule sends it higher").replace(/\.$/, "") };
}

/** Who takes a second look: someone above the person who declined. Nobody is above the chief, so there it stays. */
export const secondLook = (declinedBy: string, totalValue: number, s: Settings): Person => {
  const who = people.find((p) => p.name === declinedBy) ?? people[1];
  return nextUp(who, totalValue, s) ?? staff(s).at(-1)!;
};

/* ---------- drafts ---------- */

/** What a quote needs before anyone types a price. */
export function draftQuote(facts: CheckedFact[]) {
  const one = (f: Parameters<typeof find>[1]) => find(facts, f).at(-1)?.value ?? "Missing";
  const wet = locationsOf(facts).filter((l) => find(facts, "sprinklers", l).some((f) => f.normalized === "yes"));
  return {
    lines: [["Insured", one("insured_name")], ["Cover", "Property and general liability"], ["Starts", one("start_date")], ["Total insured value", one("total_value")], ["Liability limit, per claim", one("liability_limit")], ["Locations", locationsOf(facts).join(", ")]] as [string, string][],
    conditions: [...(wet.length ? [`Sprinklers stay in working order in ${wet.join(", ")}.`] : []), "No new claims between now and the start date.", "The application is signed by the insured."],
  };
}

/** The message that goes with a decline. A template, so the wording is the client's and never a model's. */
export function draftDecline(sub: Submission, name: string, rules: RuleCheck | null) {
  const why = rules?.hits.find((h) => h.broker)?.broker;
  return `Hi ${sub.broker.name.split(" ")[0]},

Thank you for sending us ${name || sub.subject}. We can't offer a quote for this one${why ? `, because ${why}` : ""}.

If you think we've missed something, reply to this message and tell us what. Someone senior will take a second look.

Kind regards,
Underwriting, Tarnfield Commercial Insurance`;
}
