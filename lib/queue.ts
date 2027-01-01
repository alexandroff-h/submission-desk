import { mustRefer } from "./rules";
import type { Member, Person } from "../config/client";
import type { Settings } from "../config/guide";
import { viewOf, type CaseView } from "./case";
import { span, stageLabel } from "./format";
import { firstName, plain } from "./headline";
import { identity, type Held } from "./policy-system";

export type Row = { id: string; name: string; from: string; value: string; why: string; look: string; sure: string; when: string };
/** mine: this person has the next step. */
export type Group = { key: string; title: string; mine: boolean; rows: Row[] };

const lookText = { quick: "Quick look", check: "Check key facts", read: "Read it all" };

/** Why the file is where it is, in one line. Every prepared file has one. */
function because(v: CaseView): string {
  const reason = plain(v.state.triage?.summary ?? "");
  if (v.outcome === "ask") return v.open.length > 1 ? `${v.open[0].title}, and ${v.open.length - 1} more` : (v.open[0]?.title ?? v.rules?.hits.find((x) => x.outcome === "ask")?.text ?? reason);
  if (v.outcome === "decline") return v.rules?.hits.find((x) => x.outcome === "decline")?.text ?? reason;
  if (v.outcome === "refer") return mustRefer(v.rules) || v.state.dispute ? v.route!.why : reason;
  if (v.outcome === "quote") return "Fits the rules";
  return v.rules?.hits.length ? `The agents haven't finished. ${v.rules.hits[0].text}` : "The agents haven't finished";
}

/** Everyone's files, sorted by what this person has to do with them. The list and the file screen share it. */
export function queueOf(all: Held[], person: Person, settings: Settings, team?: Member[]): Group[] {
  const groups: Group[] = (
    person.role === "assistant"
      ? [["new", "New"], ["back", "Back to you"], ["ask", "Write to the broker"], ["pass", "Ready to pass on"], ["outside", "May be outside the rules"]]
      : [["flagged", "Confirm the decline"], ["decide", person.role === "underwriter" ? "Decide" : "Referred to you"]]
  ).map(([key, title]) => ({ key, title, mine: true, rows: [] }));
  groups.push({ key: "unread", title: "New", mine: false, rows: [] }, { key: "broker", title: "Waiting for the broker", mine: false, rows: [] }, { key: "others", title: "With someone else", mine: false, rows: [] }, { key: "closed", title: "Decided", mine: false, rows: [] });

  for (const h of all) {
    const { submission: s, state } = h;
    const v = viewOf(h, all, person, settings, team);
    const { mine } = v;
    const at = v.holder ? `With ${v.holder.name}` : stageLabel[state.stage];
    let key = "others";
    let why: string = state.triage ? `${at}. ${because(v)}` : at;
    if (state.stage === "closed") [key, why] = ["closed", `${state.final!.decision === "quote" ? "Quoted" : "Declined"} by ${state.final!.by}. ${state.final!.reason}`];
    else if (state.stage === "broker") [key, why] = ["broker", v.open[0]?.title ?? "Asked"];
    else if (mine && person.role === "assistant") {
      if (!state.triage) [key, why] = ["new", state.replies.length ? "The broker's reply is in" : `${s.docs.length} ${s.docs.length === 1 ? "document" : "documents"}`];
      else if (state.handover?.back) [key, why] = ["back", state.handover.reason];
      else if (v.outcome === "ask") [key, why] = ["ask", because(v)];
      else if (v.outcome === "decline") [key, why] = ["outside", because(v)];
      else [key, why] = ["pass", `${because(v).replace(/\.$/, "")}. Goes to ${v.route!.person.name}`];
    } else if (mine) [key, why] = v.flagged ? ["flagged", because(v)] : ["decide", state.handover?.reason ?? state.dispute?.text ?? `${state.replies.length ? `${firstName(s.broker.name)} answered. ` : ""}${because(v)}`];
    else if (!state.triage && !v.holder) [key, why] = ["unread", state.replies.length ? "The broker's reply is in" : "Not read yet"];
    groups.find((g) => g.key === key)!.rows.push({
      id: s.id,
      name: identity(h).name || s.subject,
      from: `${s.broker.name}, ${s.broker.firm}`,
      value: v.facts.filter((f) => f.field === "total_value").at(-1)?.value ?? "",
      why,
      look: mine && v.confidence ? lookText[v.confidence.level] : "",
      // A decided file keeps the number from the moment of the decision.
      sure: state.final ? (state.final.suggested ? `${state.final.suggested.sure}% sure` : "") : v.confidence ? `${v.confidence.score}% sure` : "",
      when: `${span(Date.now() - Date.parse(s.received))} ago`,
    });
  }
  return groups.filter((g) => g.rows.length);
}

/** The files nobody has read, for whoever is here. */
export const unreadIn = (groups: Group[]) => groups.filter((g) => g.key === "new" || g.key === "unread").flatMap((g) => g.rows);
export const waitingFor = (groups: Group[]) => groups.filter((g) => g.mine).flatMap((g) => g.rows);
