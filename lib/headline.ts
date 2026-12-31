import type { CaseView } from "./case";
import { money } from "./format";
import { openRules } from "./rules";

const count = ["No", "One", "Two", "Three", "Four", "Five", "Six"];
export const counted = (n: number, one: string, many = `${one}s`) => `${count[n] ?? n} ${n === 1 ? one : many}`;
export const firstName = (name: string) => name.split(" ")[0];

/** Agents name rules by code. The codes stay in the record, and the screen reads without them. */
export const plain = (s: string) => s.replace(/\s+(?:under|by|per)\s+[A-Z]\d\b/g, "").replace(/\s+in\s+[A-Z]\d(?:,\s*[A-Z]\d)*(?:\s+(?:or|and)\s+[A-Z]\d)?\b/g, " in the rules").replace(/\s*\([A-Z]\d\)/g, "");

/** What the file comes down to, in one line. */
export function headline(v: CaseView): string {
  const { state, outcome, open, route, person } = v;
  const broker = firstName(v.submission.broker.name);
  if (state.final) return state.final.decision === "quote" ? `Quoted at ${money(state.final.quote?.premium ?? 0)} a year` : "Declined";
  if (!outcome) return "Not prepared yet";
  if (state.stage === "broker") return `Waiting for ${broker}`;
  if (state.dispute) return `${broker} asks for a second look`;
  const questions = open.length || openRules(v.rules).length;
  if (outcome === "ask" && questions) return person.role === "assistant" ? `${counted(questions, "question")} for ${broker}` : `${counted(questions, "question")} still open`;
  if (outcome === "decline") return v.rules?.floor === "decline" ? "A red flag" : "Probably not one you insure";
  if (outcome === "refer") return route?.person.id === person.id ? "Yours to decide" : `One for ${route?.person.name}`;
  return "Fits the rules, ready to price";
}
