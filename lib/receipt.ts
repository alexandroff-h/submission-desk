import { client } from "../config/client";
import type { Settings } from "../config/guide";
import { askAgain, inWords, placesNamed } from "./advice";
import { current, find, freeText, isClear, isoDate, locationsOf, roundOf } from "./facts";
import { firstName } from "./headline";
import type { Held } from "./policy-system";
import { redFlagged } from "./rules";
import { fields, locationFields, type CaseState, type CheckedFact, type Doc, type Field, type Issue, type Receipt, type RuleCheck } from "./types";
import { listed, unreadIn } from "./unread";

/**
 * The automatic reply to a broker. It goes out without a person, so no agent
 * writes a word of it: fixed sentences, filled with what plain code found
 * missing or different. It never mentions another broker, and never gives a
 * decision. A red flag waits for the agents to read it in its context. Until
 * then the reply only says the files are in.
 */
type Target = Receipt["on"][number];
type Ask = { text: string; on: Target[]; file?: string };

/*
 * These come out of someone's document and go into our mail. Anything that
 * isn't plainly a place, a figure or a file name stays out.
 */
const webAddress = /https?:|www\.|@|\.(?:com|net|org|io|co|info|biz|app|dev|xyz|online|site|link|me|us|ru|ly)\b/i;
const outcomeWord = /declin|reject|approv|accept|confirm|guarant|quot|\bcover|insure|bound|agree|\bpay|refund|urgent|click|call\b/i;
const place = (s: string | null) => (s && s.length <= 40 && s.split(/\s+/).length <= 6 && /^[\p{L}\d][\p{L}\d .,'#&()/-]*$/u.test(s) && !/\.\p{L}{2,}|\d{6,}|\d{3}[-. ]\d{4}/u.test(s) && !outcomeWord.test(s) ? s : null);
const figure = (s: string) => /^[$\d][\d,. ]{0,18}( ?sq ft)?$|^(yes|no)$|^\d{1,2} [A-Z][a-z]+ \d{4}$/i.test(s);
const isPlainName = (s: string) => /\.(pdf|jpe?g|png|xlsx?|csv|txt|docx?|eml|msg|heic|tiff?|zip)$/i.test(s) && !webAddress.test(s) && !outcomeWord.test(s) && !/\d{3}[-. ]\d{4}\b/.test(s);
/** A file's name when it's a plain one, or else its place among the attachments. */
function fileIn(docs: Doc[]) {
  return (name: string) => {
    if (isPlainName(name)) return name;
    const doc = docs.find((d) => d.fileName === name);
    const n = doc ? docs.filter((d) => d.fileName !== "Email" && roundOf(d.id) === roundOf(doc.id)).indexOf(doc) + 1 : 0;
    return n ? `attachment ${n}` : "one of your files";
  };
}
const subjectFor = (s: string) => {
  const plain = s.replace(/[\p{C}\s]+/gu, " ").trim().replace(/^(re:\s*)+/i, "");
  return `Re: ${!plain || webAddress.test(plain) ? "your submission" : plain}`;
};
const greeting = (sub: Held["submission"]) => `Hi ${firstName(sub.broker.name).match(/^\p{L}[\p{L}'-]{0,29}$/u)?.[0] ?? "there"},`;
const day = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));
const wordsFor = (f: Field) => inWords[f] ?? fields[f].label.toLowerCase();
const claimsFields: Field[] = ["claims_issued", "claims_count", "claims_total"];
/** How many places one sentence names. */
const NAMED = 5;

function asksFrom(facts: CheckedFact[], docs: Doc[], rules: RuleCheck, s: Settings, unread: Ask[]): Ask[] {
  const asks = [...unread];
  const on = (id: string) => rules.hits.find((h) => h.id === id)?.on ?? [];
  const file = fileIn(docs);
  const gone = (field: Field, location: string | null = null): Target => ({ field, location, kind: "missing" });
  // A quote that nobody can find may still be right, so those are left to a person.
  const doubtful = (t: { field: Field; location: string | null }) => find(facts, t.field, t.location).some((f) => !f.found);

  const history = on("K1");
  if (history.length && ![...history, { field: "claims_issued" as const, location: null }].some(doubtful)) {
    const want = `five years of claims history, issued in the last ${s.claimsHistoryDays} days`;
    const issued = find(facts, "claims_issued").map((f) => isoDate(f.normalized)).filter((d) => d !== null).sort().at(-1);
    const text = !issued ? `We couldn't find a claims history with a date on it. Could you send ${want}?` : history[0].field === "claims_issued" ? `The claims history is from ${day(issued)}. Could you send ${want}?` : "We couldn't find the number of claims in the claims history. Could you tell us how many there were in the last five years?";
    asks.push({ text, on: claimsFields.map((f) => gone(f)) });
  }

  // Places with the same gap share a sentence. A place that only a doubtful quote names is left to a person too.
  const gaps = new Map<string, { what: Field[]; places: (string | null)[] }>();
  const sites = new Map<string | null, Field[]>();
  for (const t of on("K2")) if (!doubtful(t) && (t.location === null || facts.some((f) => f.found && f.location?.toLowerCase() === t.location!.toLowerCase()))) sites.set(t.location, [...(sites.get(t.location) ?? []), t.field]);
  for (const [location, what] of sites) {
    const key = `${location === null} ${what.join()}`;
    gaps.set(key, { what, places: [...(gaps.get(key)?.places ?? []), location] });
  }
  for (const { what, places } of gaps.values()) {
    const named = places.map(place).filter((p) => p !== null);
    const where = places[0] === null ? "" : named.length < places.length ? ` for ${places.length === 1 ? "one of the locations" : `${places.length} of the locations`}` : ` for ${listed(named.length > NAMED ? [...named.slice(0, NAMED), `${named.length - NAMED} more`] : named)}`;
    if (what.includes("total_value") && !facts.some((f) => f.location)) {
      asks.push({ text: `We couldn't find the locations. Could you send a list with the ${listed(locationFields.map(wordsFor))} for each?`, on: [...new Set([...what, ...locationFields])].map((field) => gone(field)) });
      continue;
    }
    asks.push({ text: `We couldn't find the ${listed(what.map(wordsFor))}${where}. Could you send ${what.length + places.length > 2 ? "them" : "it"}?`, on: places.flatMap((location) => what.map((field) => gone(field, location))) });
  }

  for (const t of on("K3")) {
    const read = find(facts, t.field, t.location);
    const kinds = read.map((f) => docs.find((d) => d.id === f.doc));
    // Two insurers each have a claims history of their own, so different figures in those can both be right.
    if (freeText.has(t.field) || t.field === "claims_issued" || (claimsFields.includes(t.field) && kinds.every((d) => d?.kind === "claims")) || read.some((f) => !f.found || f.by)) continue;
    const seen = read.filter((f, i) => read.findIndex((x) => x.normalized === f.normalized) === i);
    const from = (f: CheckedFact) => { const d = docs.find((x) => x.id === f.doc); return !d || d.fileName === "Email" ? "your message" : file(d.fileName); };
    const where = t.location === null ? "" : ` for ${place(t.location) ?? "one of the locations"}`;
    asks.push({ text: `We found two answers on the ${wordsFor(t.field)}${where}${seen.every((f) => figure(f.value)) ? `: ${seen.map((f) => `${f.value} in ${from(f)}`).join(", ")}` : ""}. Which one is right?`, on: [{ ...t, kind: "conflict" }] });
  }
  return asks;
}

const count = ["", "One thing is", "Two things are", "Three things are", "Four things are", "Five things are", "Six things are"];

/** read: what the code found once the documents were read. Without it, the reply only says what came in. */
export function writeReceipt({ submission: sub, state }: Held, s: Settings, read?: { facts: CheckedFact[]; rules: RuleCheck }): Omit<Receipt, "at" | "seconds"> {
  const round = state.replies.length;
  const docs = [...sub.docs, ...state.replies];
  const file = fileIn(docs);
  const came = round ? state.replies.filter((d) => roundOf(d.id) === roundOf(state.replies.at(-1)!.id)) : sub.docs;
  const files = came.filter((d) => d.fileName !== "Email").map((d) => file(d.fileName));
  const earlier = (state.receipts ?? []).filter((r) => r.round === round);
  // The name is at the end of the label: "page 3 of form.pdf".
  const unread = unreadIn(docs, state.waived)
    .filter((u) => !earlier.some((r) => r.files.includes(u.label)))
    .map((u): Ask => { const name = docs.find((d) => d.id === u.id)!.fileName; return { text: askAgain(u.label.slice(0, u.label.length - name.length) + file(name)), on: [], file: u.label }; });
  const asks = !read ? unread : redFlagged(read.rules) ? [] : asksFrom(read.facts, docs, read.rules, s, unread);
  const body = [
    greeting(sub),
    earlier.length ? "We've now been through your files." : `Thank you, we have your ${round ? "reply" : "submission"}. It came with ${files.length ? listed(files) : "no files"}.`,
    ...(asks.length
      ? [`${count[asks.length] ?? `${asks.length} things are`} missing or not clear yet:`, ...asks.map((a, i) => (asks.length > 1 ? `${i + 1}. ${a.text}` : a.text)), ...(asks.some((a) => a.file) && asks.some((a) => !a.file) ? ["If the answer is in a file we couldn't read, sending that file again is enough."] : []), "Just reply to this email with the answers or the files, and we'll carry on from there."]
      : [read ? "A person here will look at it next." : "We're reading it now."]),
    "This is an automatic reply. It says nothing about whether we can offer cover. A person makes every decision.",
    `Underwriting, ${client.name}`,
  ].join("\n\n");
  return { round, subject: subjectFor(sub.subject), body, on: asks.flatMap((a) => a.on), files: asks.flatMap((a) => a.file ?? []), ...(!read && { early: true as const }) };
}

/** The red flags that the agent named too. Both can say decline for different reasons, and then the rule's own match may be wrong. */
const agreed = (rules: RuleCheck, triage: CaseState["triage"]) => {
  const says = [triage?.summary, ...(triage?.reasons ?? []).map((r) => r.text)].join(" ").toLowerCase();
  return rules.hits.flatMap(({ flag }) => (flag && (flag.kind === "word" || says.includes(flag.name.toLowerCase())) ? [flag] : []));
};

/**
 * The warning that follows when the agents and the rules agree on a red flag.
 * The broker can start looking elsewhere at once. It isn't the decline: an
 * underwriter still makes that decision, and that message goes out then.
 */
export function writeFlagNote({ submission: sub, state }: Held, rules: RuleCheck): Omit<Receipt, "at" | "seconds"> | null {
  const where = (l: string | null) => place(l) ?? "One of the locations";
  const lines = agreed(rules, state.triage).map(({ kind, name, location }) =>
    kind === "state" ? `${where(location)} is in ${name}, where we don't usually insure buildings.` : kind === "building" ? `${where(location)} is listed as ${name}, a building type we don't usually insure.` : `Your files mention ${name}, which we don't usually insure.`,
  );
  if (!lines.length) return null;
  const body = [
    greeting(sub),
    "We've now been through your files.",
    ...(lines.length > NAMED ? [...lines.slice(0, NAMED), `There are ${lines.length - NAMED} more like this.`] : lines),
    "This isn't a decision yet. An underwriter looks at it next, and you'll hear from us either way.",
    "This is an automatic reply. A person makes every decision.",
    `Underwriting, ${client.name}`,
  ].join("\n\n");
  return { round: state.replies.length, subject: subjectFor(sub.subject), body, on: [], files: [], flag: true };
}

/** True when an automatic reply already asked the broker for this. */
export function alreadyAsked(issue: Issue, state: CaseState): boolean {
  const sent = (state.receipts ?? []).filter((r) => r.round === state.replies.length);
  if (issue.file) return sent.some((r) => r.files.includes(issue.file!));
  if (issue.kind !== "missing" && issue.kind !== "conflict") return false;
  const facts = current(state.reader?.facts ?? [], state.corrections);
  const places = locationsOf(facts);
  const named = issue.location ? placesNamed(issue.location, places) : places;
  // A building that the reading didn't find wasn't in our mail either.
  if (issue.location && !named.length) return false;
  const all = issue.fields.flatMap((field) => (fields[field].per === "submission" || !named.length ? [null] : named).map((location) => ({ field, location })));
  // A question can name more than is open. What a document gives already needs no asking.
  const gaps = issue.kind === "missing" ? all.filter((t) => !isClear(facts, t.field, t.location)) : all;
  const targets = gaps.length ? gaps : all;
  return targets.length > 0 && targets.every((t) => sent.some((r) => r.on.some((x) => x.kind === issue.kind && x.field === t.field && (x.location ?? "").toLowerCase() === (t.location ?? "").toLowerCase())));
}
