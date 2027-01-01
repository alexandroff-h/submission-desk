import { current, find, locationsOf, stateOf } from "./facts";
import { readSchedule } from "./schedule";
import type { CaseState, CheckedFact, Field, PolicyEntry, Submission } from "./types";

/**
 * STAND-IN for Tarnfield's policy system. It searches this workspace's own
 * submissions and hands out made-up reference numbers. In a rollout, this file
 * is the one that changes.
 */
export type Held = { submission: Submission; state: CaseState };

const street: Record<string, string> = { road: "rd", street: "st", avenue: "ave", lane: "ln", drive: "dr", boulevard: "blvd" };
const noise = new Set(["inc", "llc", "co", "ltd", "company", "corp", "the", "and"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => street[w] ?? w).filter((w) => !noise.has(w));

function sameName(a: string, b: string) {
  const [x, y] = [words(a), words(b)].sort((p, q) => p.length - q.length);
  return x.length > 1 && x.every((w) => y.some((v) => v.startsWith(w) || w.startsWith(v)));
}
function sameAddress(a: string, b: string) {
  const [x, y] = [words(a), words(b)];
  if (x.length < 3 || x.slice(0, 3).join(" ") !== y.slice(0, 3).join(" ")) return false;
  // Every town has a Main Street. When both give a town or a postcode, one of them has to agree.
  const [p, q] = [placeOf(a), placeOf(b)];
  const known = ([[p.zip, q.zip], [p.town, q.town]] as const).filter(([m, n]) => m && n);
  return !known.length || known.some(([m, n]) => m === n);
}
function placeOf(address: string) {
  const parts = address.toLowerCase().split(",").map((s) => s.trim());
  const last = parts.findLastIndex((s) => /^[a-z]{2}(?:\s+\d{5}(?:-\d{4})?)?$/.test(s) && !/^us/.test(s));
  // "Ft. Wayne" and "Fort Wayne" are one town.
  const long: Record<string, string> = { ft: "fort", mt: "mount", st: "saint" };
  const town = last > 1 ? parts[last - 1].replaceAll(".", "").replace(/\s+/g, " ").replace(/^(ft|mt|st)(?= )/, (w) => long[w]) : undefined;
  return { zip: address.match(/\b(\d{5})(?:-\d{4})?(?:\s*,?\s*usa?)?\s*$/i)?.[1], town };
}

/** Name and addresses of a submission: what the reader found, or the application's own lines before it ran. */
export function identity({ submission, state }: Held) {
  const facts = current(state.reader?.facts ?? [], state.corrections);
  const text = submission.docs.map((d) => d.text).join("\n");
  const name = find(facts, "insured_name").at(-1)?.value ?? text.match(/^(?:(?:first )?named insured|insured|applicant)(?: name)?\s*[|:]\s*(.+)$/im)?.[1]?.trim() ?? "";
  const read = (facts.length ? facts : submission.docs.flatMap(readSchedule)).filter((f) => f.field === "address").map((f) => f.value);
  const addresses = read.length ? read : (submission.docs.find((d) => d.kind === "schedule")?.text.split("\n").slice(1).map((l) => l.split(" | ")[1] ?? "").filter(Boolean) ?? []);
  return { name, addresses };
}

export function searchSubmissions(all: Held[], query: { name: string; address: string }, exceptId: string) {
  return all.filter((h) => {
    if (h.submission.id === exceptId) return false;
    const { name, addresses } = identity(h);
    return (query.name && name && sameName(query.name, name)) || (query.address && addresses.some((a) => sameAddress(query.address, a)));
  });
}

/** The same search, run by the rule check. Only another broker's submission counts. */
export function findDuplicates(all: Held[], self: Held) {
  const { name, addresses } = identity(self);
  const found = new Set([...searchSubmissions(all, { name, address: "" }, self.submission.id), ...addresses.flatMap((address) => searchSubmissions(all, { name: "", address }, self.submission.id))]);
  return [...found].map((h) => h.submission).filter((s) => s.broker.firm !== self.submission.broker.firm);
}

/* ---------- writing to it, and reading back ---------- */

/**
 * The same steps and most field names as Guidewire PolicyCenter's public Cloud
 * API: account, submission, locations, quote, decline. Tarnfield hasn't said
 * which system it runs, so this is a model of one and not a connection.
 */
export function toPolicySystem({ submission: sub }: Held, facts: CheckedFact[]) {
  const one = (f: Field, l: string | null = null) => find(facts, f, l).at(-1)?.normalized ?? null;
  const locations = locationsOf(facts);
  const state = stateOf(find(facts, "address", locations[0] ?? null)[0]?.value ?? "");
  return {
    account: { accountHolder: find(facts, "insured_name").at(-1)?.value ?? null, producerCode: sub.broker.firm },
    submission: { baseState: state, jobEffectiveDate: one("start_date"), producerCode: sub.broker.firm, product: "CommercialPackage" },
    locations: locations.map((l) => ({ name: l, addressLine1: find(facts, "address", l)[0]?.value ?? null, yearBuilt: one("year_built", l), totalArea: one("area_sqft", l), constructionType: one("construction", l), sprinklered: one("sprinklers", l), insuredValue: one("location_value", l) })),
    coverages: { property: one("total_value"), liabilityPerClaim: one("liability_limit") },
  };
}

/** What such a system refuses to rate without. */
export function missingForPolicySystem(payload: ReturnType<typeof toPolicySystem>) {
  const names: Record<string, string> = { yearBuilt: "year built", totalArea: "floor area", constructionType: "construction", sprinklered: "sprinklers", insuredValue: "insured value", addressLine1: "address" };
  return [
    ...(payload.account.accountHolder ? [] : ["The insured's name is missing."]),
    ...(payload.submission.jobEffectiveDate ? [] : ["The start date is missing."]),
    ...payload.locations.flatMap((l) => Object.entries(names).filter(([k]) => !l[k as keyof typeof l]).map(([, n]) => `${l.name}: the ${n} is missing.`)),
  ];
}

export const createSubmission = (n: number, payload: ReturnType<typeof toPolicySystem>): PolicyEntry => ({ submissionNumber: `TCI-${1040 + n}`, status: "Draft", errors: missingForPolicySystem(payload) });
/** Fails, like the real one, while something it needs is missing. */
export function requestQuote(entry: PolicyEntry, payload: ReturnType<typeof toPolicySystem>): PolicyEntry {
  const errors = missingForPolicySystem(payload);
  return errors.length ? { ...entry, errors } : { ...entry, status: "Quoted", quoteNumber: `${entry.submissionNumber}-1`, errors: [] };
}
export const declineSubmission = (entry: PolicyEntry): PolicyEntry => ({ ...entry, status: "Declined", errors: [] });
