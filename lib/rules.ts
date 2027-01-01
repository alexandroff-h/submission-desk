import type { Outcome, Settings } from "../config/guide";
import { stateNames } from "../config/guide";
import { keyOf, mentionsOf, readingOf } from "./flags";
import { disagree, find, isClear, isoDate, locationsOf, num, stateOf } from "./facts";
import { listed as listing, unreadIn } from "./unread";
import { fieldNames, fields, locationFields, type CheckedFact, type Doc, type Field, type RuleCheck, type RuleHit, type CaseState, type Submission } from "./types";

/**
 * The appetite guide again, in plain code. No model is involved. It decides
 * nothing: it gives the strictest outcome that the guide requires, so the
 * screen can warn when an agent recommends something softer.
 */
const rank: Record<Outcome, number> = { quote: 0, refer: 1, ask: 2, decline: 3 };
export const isSofter = (a: Outcome, b: Outcome) => rank[a] < rank[b];

/** Facts that no guideline uses, so a disagreement on them doesn't stop the file. */
const unused = new Set<Field>(["start_date"]);

/** True when the guide sends the file up, or it would be an exception to the appetite. Dana: any exception is referred, whatever its size. */
export const mustRefer = (r: RuleCheck | null) => Boolean(r?.hits.some((h) => h.outcome === "refer" || h.outcome === "decline"));

/** What the broker still has to answer. Nobody can quote while any of it is open. */
export const openRules = (r: RuleCheck | null) => r?.hits.filter((h) => h.outcome === "ask") ?? [];

/** True when a rule that the client set, and not an agent, says no. */
export const redFlagged = (r: RuleCheck | null) => Boolean(r?.hits.some((h) => h.outcome === "decline"));

export function checkRules(facts: CheckedFact[], docs: Doc[], duplicates: Submission[], received: string, limits: Settings, read?: CaseState["triage"], waived?: string[], settled?: CaseState["settled"]): RuleCheck {
  const hits: RuleHit[] = [];
  const hit = (id: string, outcome: RuleHit["outcome"], text: string, broker?: string, on?: RuleHit["on"], flag?: RuleHit["flag"], line?: RuleHit["line"]) => hits.push({ id, outcome, text, ...(broker && { broker }), ...(on && { on }), ...(flag && { flag }), ...(line && { line }) });
  const history: RuleHit["on"] = [{ field: "claims_issued", location: null }, { field: "claims_count", location: null }];
  const values = (f: Field, loc: string | null = null) => find(facts, f, loc).map((x) => x.normalized);
  const max = (f: Field, loc: string | null = null) => values(f, loc).map(num).reduce<number | null>((m, n) => (n === null ? m : Math.max(m ?? 0, n)), null);
  const locations = locationsOf(facts);

  // The code can judge states, building types and red-flag words. Whether an industry fits is left to the agent and the people.
  // A word can mislead: "no fireworks on site". So the agent reads it in context, and only a clear "not about them" takes the flag away.
  // When the documents leave it open, the broker is asked. A person who knows can settle it too.
  const cleared: RuleCheck["cleared"] = [];
  const unclear: RuleCheck["unclear"] = [];
  let [word, unread, listed] = ["", "", ""];
  const mentions = mentionsOf(facts, docs, limits.redFlags);
  const where = (w: string) => mentions.filter((m) => m.found === w).map(({ doc, line }) => ({ doc, line }))[0];
  for (const w of limits.redFlags) {
    const here = mentions.filter((m) => m.word === w);
    if (!here.length) continue;
    const says = readingOf(w, here, read, limits.redFlags);
    const lines = here.map(({ doc, line }) => ({ doc, line }));
    // Our mail uses the word from the rules. What stands in a document could be anything that starts with it.
    const name = here[0].found === `${w}s` ? `${w}s` : w;
    const person = settled?.find((x) => x.words?.includes(w));
    // What a person typed after that is news, so it counts again.
    if (person && says?.applies !== "yes" && here.every((m) => m.doc || read?.seen?.includes(keyOf(m)))) cleared.push({ rule: w, word: here[0].found, name, why: person.reason, lines, by: person.by });
    else if (says?.applies === "no") cleared.push({ rule: w, word: here[0].found, name, why: says.why, lines });
    else if (says?.applies === "unclear") unclear.push({ rule: w, word: here[0].found, name, why: says.why, lines });
    else if (says) {
      word ||= here[0].found;
      listed ||= name;
    }
    else unread ||= here[0].found;
  }
  if (word) unread = "";
  word ||= unread;
  if (word) hit("D1", "decline", `The documents mention “${word}”, which is a red flag.`, `the documents mention ${word}, which we don't insure`, undefined, listed ? { kind: "word", name: listed, location: null } : undefined, where(word));
  if (unclear.length) hit("K5", "ask", `The documents mention ${listing(unclear.map((u) => u.name))}, and don't say whether the business has anything to do with ${unclear.length > 1 ? "them" : "it"}.`);
  for (const l of locations) {
    const state = find(facts, "address", l).map((f) => stateOf(f.value) ?? stateOf(f.normalized)).find((c) => c && !limits.states.includes(c));
    if (state) hit("D1", "decline", `${l} is in ${stateNames[state] ?? state}, which is not on the list of states.`, `${l} is in ${stateNames[state] ?? state}, where we don't insure buildings`, undefined, { kind: "state", name: stateNames[state] ?? state, location: l });
    const type = values("construction", l).find((v) => limits.buildingFlags.some((w) => v.toLowerCase().includes(w)));
    const listedType = type && limits.buildingFlags.find((w) => type.toLowerCase().includes(w));
    if (type) hit("D1", "decline", `${l} is ${type}, which is not a building type we insure.`, `the building in ${l} is ${type}, a type we don't insure`, undefined, { kind: "building", name: listedType!, location: l });
  }

  const total = Math.max(max("total_value") ?? 0, locations.reduce((n, l) => n + (max("location_value", l) ?? 0), 0));
  if (total > limits.underwriterAuthority) hit("R1", "refer", "The total insured value is above an underwriter's authority.");
  if (total > limits.seniorAuthority) hit("R6", "refer", "The total insured value is above a senior underwriter's authority.");

  const claims = max("claims_count");
  const paid = max("claims_total") ?? 0;
  const issued = values("claims_issued").map(isoDate).filter((d) => d !== null).sort().at(-1);
  if (!issued) hit("K1", "ask", "There is no claims history with a date on it.", undefined, history);
  else if (Date.parse(received) - Date.parse(issued) > limits.claimsHistoryDays * 86_400_000) hit("K1", "ask", `The claims history is more than ${limits.claimsHistoryDays} days old.`, undefined, history.slice(0, 1));
  else if (claims === null) hit("K1", "ask", "The claims history doesn't say how many claims there were.", undefined, history.slice(1));
  if ((claims ?? 0) >= limits.referClaims || paid > limits.referClaimsTotal) hit("R4", "refer", "The claims need a senior underwriter.");

  if ((max("revenue") ?? 0) > limits.maxRevenue || (max("liability_limit") ?? 0) > limits.maxLiabilityLimit) hit("R5", "refer", "The liability side needs a senior underwriter.");

  const gaps: NonNullable<RuleHit["on"]> = [];
  const clashes: NonNullable<RuleHit["on"]> = [];
  const name = (x: (typeof gaps)[number]) => (x.field === "total_value" && !locations.length ? "locations and values" : x.field === "address" ? "full address with the state" : fields[x.field].label.toLowerCase()) + (x.location ? ` for ${x.location}` : "");
  for (const l of locations) {
    // Without a state nobody can tell whether the building is somewhere the client insures.
    if (!isClear(facts, "address", l)) gaps.push({ field: "address", location: l });
    const year = values("year_built", l).map(num).filter((n) => n !== null);
    if (year.some((y) => y < limits.oldestYearBuilt)) hit("R2", "refer", `${l} was built before ${limits.oldestYearBuilt}.`);
    if ((max("area_sqft", l) ?? 0) > limits.areaNeedingSprinklers && values("sprinklers", l).some((v) => v.trim().toLowerCase() === "no")) hit("R3", "refer", `${l} is large and has no sprinklers on at least one document.`);
    for (const f of locationFields) {
      const readings = find(facts, f, l);
      // "Partly" or "see the note" is not an answer about sprinklers.
      if (readings.every((r) => r.normalized === "unclear") && fields[f].required && f !== "address" && f !== "location_value") gaps.push({ field: f, location: l });
      if (disagree(f, readings)) clashes.push({ field: f, location: l });
    }
  }
  for (const f of fieldNames) if (fields[f].per === "submission" && !unused.has(f) && disagree(f, find(facts, f))) clashes.push({ field: f, location: null });
  if (!locations.length || max("total_value") === null) gaps.push({ field: "total_value", location: null });
  if (gaps.length) hit("K2", "ask", `Still missing: ${gaps.map(name).join(" and ")}.`, undefined, gaps);
  if (clashes.length) hit("K3", "ask", `The documents disagree on ${clashes.map((c) => `the ${name(c)}`).join(" and ")}.`, undefined, clashes);
  if (duplicates.length) hit("K4", "ask", "Another broker has sent the same business.");

  const unopened = unreadIn(docs, waived).map((u) => u.label);
  return { floor: hits.reduce<Outcome>((m, h) => (isSofter(m, h.outcome) ? h.outcome : m), "quote"), hits, total, cleared, unclear, unopened, ...(unread && { unread }) };
}
