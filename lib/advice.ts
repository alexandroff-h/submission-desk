import { nextRole, type Member, type Person, type Role } from "../config/client";
import { stateNames, type Outcome, type Settings } from "../config/guide";
import { current, find, freeText, isClear, locationsOf, newestRound, num, stateOf } from "./facts";
import { money } from "./format";
import { listed, unreadIn } from "./unread";
import { docSpots, factSpots, lineSpots, spotsFor, trim, type Spot } from "./proof";
import { isSofter, mustRefer, openRules, redFlagged } from "./rules";
import { fields, type CaseState, type CheckedFact, type Doc, type Field, type Issue, type RuleCheck, type Submission } from "./types";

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

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
/**
 * The locations a question names. An agent can write "Dayton" or "4 Hill St,
 * Dayton" where the schedule's name is "Dayton, 4 Hill St".
 */
export function placesNamed(text: string, places: string[]) {
  const exact = places.find((p) => at(p, text.trim()));
  if (exact) return [exact];
  const says = plain(text);
  const town = (p: string) => plain(p.split(",")[0]);
  const street = (p: string) => p.split(",").slice(1).join(",").trim();
  const named = places.filter((p) => says.includes(plain(p)) || (street(p) && says.includes(plain(street(p)))));
  // A town with several sites stands for all of them, unless the text names one.
  return places.filter((p) => named.includes(p) || (says.includes(town(p)) && !named.some((n) => town(n) === town(p))));
}
/** When nothing matches it's about all of them, so a question never points at a building that isn't in the file. */
function placesIn(text: string | null, places: string[]) {
  const found = text ? placesNamed(text, places) : [];
  return found.length ? found : places;
}

/** The facts a question is about: one for each town when it names none. */
export function targetsOf(issue: Issue, state: CaseState): { field: Field; location: string | null }[] {
  const towns = placesIn(issue.location, locationsOf(current(state.reader?.facts ?? [], state.corrections)));
  return issue.fields.flatMap((field) => (fields[field].per === "submission" ? [null] : towns).map((location) => ({ field, location })));
}
type Target = ReturnType<typeof targetsOf>[number];

/** True when a person typed this after the broker's newest reply. An older value stands next to the reply, so it answers nothing yet. */
const isTyped = (t: Target, state: CaseState) => state.corrections.some((c) => c.field === t.field && at(c.location, t.location) && (c.round ?? 0) >= newestRound(state.replies));

/** What a person can still type to answer a question. A missing claims history has to be a document, and what a business does has no one value. */
export function toType(issue: Issue, state: CaseState, rules: RuleCheck): Target[] {
  const facts = current(state.reader?.facts ?? [], state.corrections);
  const left = targetsOf(issue, state).filter((t) => t.field !== "operations" && (issue.kind === "conflict" || (t.field !== "claims_count" && t.field !== "claims_issued")) && !isTyped(t, state));
  const gaps = issue.kind === "missing" ? left.filter((t) => !isClear(facts, t.field, t.location)) : left;
  return gaps.length || !rulesNeed(issue, state, rules) ? gaps : left;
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
  const facts = current(state.reader?.facts ?? [], state.corrections);
  // A gap closes when nothing it asks for is missing any more. The code can't compare wording, so a question about it needs an answer for every town. For the rest the rule check says when it's enough.
  const typed = (i: Issue) => {
    const targets = targetsOf(i, state);
    return targets.some((t) => isTyped(t, state)) && targets.every((t) => isTyped(t, state) || (i.kind === "missing" ? isClear(facts, t.field, t.location) : !freeText.has(t.field)));
  };
  const said = (i: Issue) => state.settled?.some((s) => s.title === i.title);
  const settled = (i: Issue) => (i.kind === "duplicate" ? !twice : (typed(i) || said(i)) && !rulesNeed(i, state, rules));
  // The checker can ask about the same red-flag word. One question is enough, and so is one answer.
  const word = new RegExp([...rules.unclear, ...rules.cleared.filter((c) => c.by)].map((u) => u.rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "(?!)", "i");
  const open: Issue[] = state.checker.issues.filter((i) => !settled(i) && !(i.fields.every((f) => f === "operations") && word.test(`${i.title} ${i.detail}`)));
  const covered = (x: { field: Field; location: string | null }) => open.some((i) => targetsOf(i, state).some((t) => t.field === x.field && at(t.location, x.location)));
  for (const h of asks) {
    if (h.id === "K4" && !open.some((i) => i.kind === "duplicate")) open.push({ kind: "duplicate", fields: ["insured_name"], location: null, title: "Another broker sent the same business", detail: "Only the insured can say who acts for them, in a letter." });
    if (h.id === "K5") open.push({ kind: "unclear", fields: ["operations"], location: null, title: `Do they make, sell or store ${listed(rules.unclear.map((u) => u.name))}?`, detail: [...new Set(rules.unclear.map((u) => u.why))].join(" "), words: rules.unclear.map((u) => u.rule), names: rules.unclear.map((u) => u.name) });
    if (h.id === "K1" && !h.on!.some(covered)) open.push({ kind: "missing", fields: h.on!.map((x) => x.field), location: null, title: h.text.replace(/\.$/, ""), detail: "The rules need a recent one before anyone quotes." });
    if (h.id === "K2" || h.id === "K3")
      for (const x of h.on!.filter((x) => !covered(x))) {
        const what = (x.field === "address" ? "Full address with the state" : fields[x.field].label) + (x.location ? ` for ${x.location}` : "");
        open.push(h.id === "K2" ? { kind: "missing", fields: [x.field], location: x.location, title: `Missing: ${what.charAt(0).toLowerCase()}${what.slice(1)}`, detail: "The rules can't be checked without it." } : { kind: "conflict", fields: [x.field], location: x.location, title: `${what}: two different answers`, detail: "Ask the broker which is right, or type it if you know." });
      }
  }
  for (const file of rules.unopened) {
    const title = `${file} couldn't be read`;
    if (!said({ title } as Issue)) open.push({ kind: "missing", fields: [], location: null, title, detail: "Nobody knows what's in it. Ask for it again, or open the original and say why it doesn't matter.", file });
  }
  return open;
}

/** The red flag as the reason for a decline. An underwriter confirms it or writes their own. */
export const flagReason = (rules: RuleCheck | null) => `Red flag confirmed. ${rules?.hits.find((h) => h.outcome === "decline")?.text ?? ""}`.trim();

/** What a fact is called in the middle of a sentence, where its label doesn't fit. */
export const inWords: Partial<Record<Field, string>> = { insured_name: "insured's legal name", operations: "work the business does", start_date: "start date of the cover", claims_count: "number of claims in the last five years", claims_total: "amount paid in claims", claims_issued: "date of the claims history", liability_limit: "liability limit per claim", address: "full address with the state" };
export const askAgain = (file: string) => `We couldn't read ${file}. Could you send ${file.startsWith("pages ") ? "them" : "it"} again as a PDF with text in it, or as an .xlsx spreadsheet?`;
/** A neutral question. It doesn't say that the answer can end in a decline, and asks for nothing that the files have already said. */
export const askAbout = (names: string[]) => `Your files mention ${listed(names)}. Does the business make, sell, store or use any?`;
/** A question in words for the broker, for one that the agents' message doesn't have. */
export function askBroker(issue: Issue, s: Settings): string {
  if (issue.file) return askAgain(issue.file);
  if (issue.names) return askAbout(issue.names);
  const what = (issue.fields.length ? issue.fields.map((f) => inWords[f] ?? fields[f].label.toLowerCase()).join(" and ") : "business") + (issue.location ? ` for ${issue.location}` : "");
  if (issue.kind === "duplicate") return "Another broker has sent us this business too. Could you send a letter from the insured that names who acts for them?";
  if (issue.kind === "missing" && (issue.fields.includes("claims_issued") || issue.fields.includes("claims_count"))) return `Could you send five years of claims history, issued in the last ${s.claimsHistoryDays} days?`;
  if (issue.kind === "missing") return `Could you send us the ${what}?`;
  if (issue.kind === "unclear") return issue.fields.includes("operations") ? "Could you tell us exactly what the business does?" : `Could you tell us more about the ${what}?`;
  // One of the two can be a value that a person typed, so this doesn't say "your documents".
  return `We have two different answers on the ${what}. Which one is right?`;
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

/** points: what it takes off the score. see: where a person can check it. */
export type Reason = { text: string; points?: number; see: Spot[] };
export type Confidence = { score: number; level: "quick" | "check" | "read"; reasons: Reason[] };
/** The record keeps the words, and the documents are in it anyway. */
export const inRecord = (c: Confidence | null | undefined) => c && { ...c, reasons: c.reasons.map((r) => r.text) };
export const levelText: Record<Confidence["level"], string> = { quick: "A quick look is enough", check: "Check the key facts", read: "Read the whole file" };

/**
 * How far the suggestion is backed by something other than the agent. It is
 * worked out from checks that anyone can repeat. We don't ask the model how sure
 * it is, because a model can be sure and wrong. The weights are our guess and
 * have to be tuned on files the client has already decided.
 */
export function confidenceIn(state: CaseState, facts: CheckedFact[], rules: RuleCheck, s: Settings, docs: Doc[] = []): Confidence | null {
  if (!state.triage || !state.checker) return null;
  const says = suggestedBy(state, rules)!;
  const reasons: Reason[] = [];
  let score = 97;
  const minus = (points: number, text: string, see: Spot[]) => ((score -= points), reasons.push({ text, points, see }));
  const unfound = facts.filter((f) => !f.found);
  const vague = openIssues(state, rules).filter((i) => i.kind === "unclear");
  const scans = docs.filter((d) => d.scanned);
  const business = factSpots(docs, find(facts, "operations"));
  // What the rules found, strictest first, as the lines that it rests on.
  const found = (...ids: string[]) => trim([...new Set(ids)].flatMap((id) => spotsFor(id, facts, rules, docs)));
  if (says === "decline" && !redFlagged(rules)) minus(32, "No red flag matches. The agent judged on its own that this isn't something you insure.", business);
  else if (says !== rules.floor) minus(isSofter(says, rules.floor) ? 45 : 25, `The rule check came to a different answer. ${rules.hits.length ? rules.hits.filter((h) => h.outcome === rules.floor).map((h) => h.text).join(" ") : "No rule stops a quote."}`, rules.hits.length ? found(...rules.hits.filter((h) => h.outcome === rules.floor).map((h) => h.id)) : found(...(state.triage.reasons.slice(0, 1).map((r) => r.guideline))));
  if (says === "quote") minus(6, "Only the agent judged that the industry fits.", business);
  const words = rules.cleared.filter((c) => !c.by);
  if (words.length) minus(10, `Only the agent judged that ${words.map((c) => `“${c.word}”`).join(" and ")} ${words.length > 1 ? "aren't" : "isn't"} about this business.`, lineSpots(docs, words.flatMap((c) => c.lines)));
  if (rules.unread) minus(15, `No agent has read “${rules.unread}” in its context yet.`, found("D1"));
  if (unfound.length) minus(Math.min(40, unfound.length * 10), `${unfound.length === 1 ? "One value isn't" : `${unfound.length} values aren't`} in the document the agent named.`, factSpots(docs, unfound, true));
  if (scans.length) minus(10, `${scans.length === 1 ? "One document is a scan" : `${scans.length} documents are scans`} that the AI typed out. Compare the key facts with the original.`, docSpots(docs, scans.map((d) => d.id)));
  if (rules.unopened.length) minus(15, `Nobody could read ${listed(rules.unopened)}.`, docSpots(docs, unreadIn(docs, state.waived).map((u) => u.id)));
  if (vague.length && says !== "decline") minus(vague.length * 8, `Still vague: ${vague.map((i) => i.title.replace(/[.]$/, "")).join("; ")}.`.replace("?.", "?"), vague.flatMap((i) => (i.words ? found("K5") : factSpots(docs, targetsOf(i, state).flatMap((t) => find(facts, t.field, t.location))))).slice(0, 4));
  if (state.stale) {
    const since = (at?: string) => !at || at > state.triage!.run.at;
    const typed = facts.filter((f) => f.by);
    const newest = typed.filter((f) => since(f.at));
    // A saved answer can be newer than the value and still not know it.
    const values = newest.length ? newest : state.triage.run.mode === "recorded" ? typed : [];
    if (values.length) minus(15, `${values.length === 1 ? "A value was" : `${values.length} values were`} corrected after the agents finished.`, factSpots(docs, values));
    else if (state.brokerNamed && since(state.brokerNamed.at)) minus(15, `After the agents finished, ${state.brokerNamed.by} marked this broker as the one the insured named.`, []);
    else minus(15, "Something changed after the agents finished, and they haven't read the file again.", []);
  }
  if (state.settled?.length) minus(5, `A person settled this without a document: ${state.settled.map((x) => `${x.title.replace(/[.]$/, "")} (${x.by}: ${x.reason.replace(/[.]$/, "")})`).join("; ")}.`, []);
  if (state.dispute) minus(30, `The broker says the first decline was wrong: “${state.dispute.text.length > 160 ? `${state.dispute.text.slice(0, 160).trim()}…` : state.dispute.text}”`, []);
  if (!reasons.length) reasons.push({ text: `The rule check agrees${rules.hits.some((h) => h.id === "D1" && / is a red flag/.test(h.text)) ? ", the agent read the red-flag word in its context" : ""}, and every quote was found in the documents.`, see: rules.hits.length ? found(...rules.hits.filter((h) => h.outcome === rules.floor).map((h) => h.id)) : [{ label: "All facts", fact: "all" }] });
  score = Math.max(5, score);
  // Being sure isn't the same as being safe: a file that can end in a quote always gets its key facts checked.
  const risky = says === "quote" || says === "refer";
  if (risky && score >= s.quickAt) reasons.push({ text: "It can end in a quote, so the key facts always need a check.", see: [{ label: "All facts", fact: "all" }] });
  return { score, level: score < s.readAt ? "read" : score < s.quickAt || risky ? "check" : "quick", reasons };
}

/* ---------- the few facts that decide it ---------- */

/** stops: it keeps the file from a plain quote. asks: only the broker can settle it, so the questions already show it. */
export type Anchor = { label: string; fact?: CheckedFact; value: string; note: string; stops: boolean; asks?: boolean; /** The line that proves it, when that says more than the fact. */ said?: { doc: string; line: string } };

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
  const missing = hit("K2").find((h) => h.on?.some((x) => x.field !== "address"));
  const clash = hit("K3")[0];
  const lost = locations.filter((l) => !isClear(facts, "address", l));
  const place = flags.find((h) => / is in /.test(h.text));
  const flag = flags.find((h) => h !== place);
  // The source on the card has to show what the title says: the line with the word, or the building type.
  const type = flag?.flag?.kind === "building" ? find(facts, "construction", flag.flag.location).find((f) => f.normalized.toLowerCase().includes(flag.flag!.name)) : undefined;
  const out: Anchor[] = [
    { label: "Business", fact: type ?? operations, said: flag?.line, value: operations?.value ?? "Missing", note: flag?.text ?? (says === "decline" && !flags.length ? "No listed industry matches" : rules.unclear.length ? `The files mention ${listed(rules.unclear.map((u) => u.name))} and don't say why` : rules.cleared.length ? (rules.cleared.length > 1 ? "The red-flag words aren't about them" : "The red-flag word isn't about them") : "No red flags"), stops: Boolean(flag) || (says === "decline" && !flags.length) || rules.unclear.length > 0, asks: !flag && says !== "decline" && rules.unclear.length > 0 },
    { label: "Where", fact: locations.length ? find(facts, "address", locations[0])[0] : undefined, value: `${locations.length} ${locations.length === 1 ? "location" : "locations"} in ${states.map((c) => stateNames[c] ?? c).join(", ") || "an unknown state"}`, note: place?.text ?? (!locations.length ? "No location in the documents" : lost.length ? `No state in the address for ${lost.join(" and ")}` : "On your list of states"), stops: Boolean(place) || lost.length > 0, asks: !place && lost.length > 0 },
    { label: "Total insured value", fact: total, value: total?.value ?? "Missing", note: (more ? `The locations add up to ${money(value)}. ` : "") + (value > s.seniorAuthority ? `Above a senior's ${money(s.seniorAuthority)}` : value > s.underwriterAuthority ? `Above an underwriter's ${money(s.underwriterAuthority)}` : `Within an underwriter's ${money(s.underwriterAuthority)}`), stops: value > s.underwriterAuthority },
    { label: "Claims in five years", fact: claims, value: claims ? `${num(claims.normalized) === 0 ? "None" : /claim/i.test(claims.value) ? claims.value : `${claims.value} ${claims.normalized === "1" ? "claim" : "claims"}`}${paid && num(paid.normalized) ? `, ${paid.value} paid` : ""}` : "Missing", note: history?.text ?? hit("R4")[0]?.text ?? "History is recent enough", stops: Boolean(history ?? hit("R4")[0]), asks: Boolean(history) },
    { label: "Buildings", fact: dry[0] ?? years[0], value: `${years[0] ? `Oldest from ${years[0].value}` : "No year built"}, ${dry.length ? "not all with sprinklers" : "all with sprinklers"}`, note: clash?.text ?? missing?.text ?? hit("R2", "R3")[0]?.text ?? "Nothing missing, nothing in conflict", stops: Boolean(clash ?? missing ?? hit("R2", "R3")[0]), asks: Boolean(clash ?? missing) },
  ];
  const liability = hit("R5")[0];
  const twice = hit("K4")[0];
  if (twice) out.push({ label: "Broker", value: "Two brokers", note: twice.text, stops: true, asks: true });
  if (liability) out.push({ label: "Liability limit", fact: one("liability_limit"), value: one("liability_limit")?.value ?? "", note: liability.text, stops: true });
  return out;
}

/* ---------- who decides ---------- */

/** The first role that may decide this file under the rules. A decline needs no higher authority, so it starts with an underwriter. */
export function routeTo(rules: RuleCheck, totalValue: number, s: Settings): { role: Role; why: string } {
  const limit = s.underwriterAuthority;
  if (redFlagged(rules)) return { role: "underwriter", why: "It has a red flag, and an underwriter can decline it" };
  if (totalValue <= limit && !mustRefer(rules)) return { role: "underwriter", why: `It's within the ${money(limit)} limit and no rule sends it higher` };
  const role = nextRole("underwriter", totalValue, s)!;
  const rule = rules.hits.find((h) => h.outcome === "refer" && h.id !== "R1" && h.id !== "R6");
  return { role, why: totalValue > limit ? `${money(totalValue)} is above the ${money(totalValue > s.seniorAuthority ? s.seniorAuthority : limit)} limit` : (rule?.text ?? "A rule sends it higher").replace(/\.$/, "") };
}

/** What the person who decided was then. An older record has only the name. When that person has left too, it counts as the highest, so a second look never goes down. */
export const roleThen = (d: { by: string; role?: Role }, team: Member[]): Role => d.role ?? team.find((p) => p.name === d.by)?.role ?? "chief";
/** Who takes a second look: someone above the person who declined. Nobody is above the chief, so there it stays. */
export const secondLook = (declined: { by: string; role?: Role }, totalValue: number, s: Settings, team: Member[]): Role => nextRole(roleThen(declined, team), totalValue, s) ?? "chief";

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

/** The message that carries a quote to the broker. A template too: every number in it is from the file or typed by a person. */
export function draftOffer(sub: Submission, name: string, facts: CheckedFact[], { premium, deductible }: { premium: number; deductible: number | null }, by: string) {
  const { lines, conditions } = draftQuote(facts);
  const terms = [["Yearly premium", money(premium)], ...(deductible === null ? [] : [["Deductible", money(deductible)]]), ...lines.filter(([k]) => k !== "Insured")];
  return `Hi ${sub.broker.name.split(" ")[0]},

We can offer a quote for ${name || sub.subject}.

${terms.map(([k, v]) => `${k}: ${v}`).join("\n")}

The quote has these conditions:
${conditions.map((c) => `- ${c}`).join("\n")}

To go ahead, or if you have a question, reply to this email.

Kind regards,
${by}
Underwriting, Tarnfield Commercial Insurance`;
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
