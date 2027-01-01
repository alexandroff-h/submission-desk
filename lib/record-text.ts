import type { Outcome } from "../config/guide";
import { outcomeLabel } from "./format";
import { fields, type Field, type RecordEvent } from "./types";

/** Turns the detail of one record entry into labelled lines that a person can read. The download keeps the raw detail. */
export function describe({ detail }: RecordEvent): [string, string][] {
  const d = (detail ?? {}) as Record<string, any>;
  const out: [string, string][] = [];
  const add = (k: string, v: unknown) => void (v !== undefined && v !== null && v !== "" && out.push([k, String(v)]));
  const list = (xs: string[]) => xs.join("\n");
  if (d.recommendation) {
    add("Suggested", outcomeLabel[d.recommendation as Outcome]);
    add("", d.summary);
    add("Reasons", list(d.reasons.map((r: any) => `${r.guideline}: ${r.text}`)));
  }
  if (d.flags?.length) add("Red-flag words in context", list(d.flags.map((f: any) => `“${f.word}” ${{ yes: "applies", true: "applies", unclear: "isn't clear" }[String(f.applies)] ?? "doesn't apply"}. ${f.why}`)));
  if (d.issues) add("Open questions", d.issues.length ? list(d.issues.map((i: any) => i.title)) : "None");
  if (d.before) add("Before", d.before.length ? d.before.join(" / ") : "Missing");
  add("After", d.after);
  if (d.body) {
    add("Subject", d.subject);
    add("Message", d.body);
    if (d.automatic) add("Approved by", "Nobody. The sentences are fixed");
    else add("Changed by a person before approval", d.changedByPerson ? "Yes" : "No");
    if (d.secondsAfterArrival) add("After the email came", `${d.secondsAfterArrival} s`);
  } else add("Subject", d.subject);
  if (d.policySystem) add("Policy system", [`${d.policySystem.quoteNumber ?? d.policySystem.submissionNumber}, ${d.policySystem.status.toLowerCase()}`, ...d.policySystem.errors].join("\n"));
  if (d.otherBrokers) add("Also sent by", d.otherBrokers.join(", "));
  add("Sent there because", d.route);
  add("Why this person", d.person);
  if (d.confidence) add("How sure", `${d.suggestionNow ? `${outcomeLabel[d.suggestionNow as Outcome]} after a person's changes, ` : ""}${d.confidence.score}%. ${d.confidence.reasons.join(" ")}`);
  if (d.quote) add("Quote", list([`$${d.quote.premium.toLocaleString("en-US")} a year${d.quote.deductible !== null ? `, $${d.quote.deductible.toLocaleString("en-US")} deductible` : ""}`, ...d.quote.conditions]));
  add("Message to the broker", d.declineMessage ?? d.quoteMessage);
  add("The broker wrote", d.message);
  if (d.earlierDecision) add("Earlier decision", `Declined by ${d.earlierDecision.by}. ${d.earlierDecision.reason}`);
  if (d.openQuestions?.length) add("Passed with open questions", list(d.openQuestions));
  add("Why", d.reason);
  if (d.reasonFilledIn) add("Where the reason comes from", `The rule filled it in, and the person confirmed it${d.confirmedFromList ? " from the list" : ""}`);
  if (d.agentSuggestion) add("Agents suggested", outcomeLabel[d.agentSuggestion as Outcome]);
  if (d.guideCheck) add("Rule check", `${outcomeLabel[d.guideCheck.floor as Outcome]}${d.guideCheck.hits.length ? `. ${d.guideCheck.hits.map((h: any) => `${h.id}: ${h.text}`).join(" ")}` : ""}`);
  if (d.differsFromSuggestionOrGuide) add("Differs from the suggestion or the rules", "Yes");
  add("Rules in force", d.rulesVersion && `Version ${d.rulesVersion}`);
  add("Agents ran on", (d.agentVersion || d.version) && `Version ${d.agentVersion || d.version}`);
  if (d.agentSuggestion && !d.agentVersion) add("Agents", "A saved answer. They didn't run on this file");
  if (d.waitingFor?.length) add("Asked the broker for", list(d.waitingFor));
  if (d.documents) add("Documents", list(d.documents.map((x: any) => x.name + (x.note ? ` (${x.note})` : ""))));
  if (d.tools?.length) add("Tools used", list(d.tools.map((t: any) => `${t.name.replaceAll("_", " ")}: ${Object.values(t.input).join(", ")}`)));
  return out;
}

/** The facts of an entry, one row for each value, with every document that gave it. */
export function factRows({ detail }: RecordEvent) {
  const rows = new Map<string, { fact: string; value: string; from: string[] }>();
  for (const f of ((detail as any)?.facts ?? []) as any[]) {
    const fact = `${f.fact ?? fields[f.field as Field].label}${f.location ? `, ${f.location}` : ""}`;
    const from = f.source ? (f.source.startsWith("corrected") ? f.source : f.source.split(":")[0]) : f.doc;
    const missing = f.found === false || f.foundInDocument === false ? " (quote not found)" : "";
    const row = rows.get(fact + f.value) ?? { fact, value: f.value as string, from: [] as string[] };
    if (!row.from.includes(from + missing)) row.from.push(from + missing);
    rows.set(fact + f.value, row);
  }
  return [...rows.values()];
}
