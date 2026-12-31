import type { Person } from "../config/client";
import type { Settings } from "../config/guide";
import { viewOf } from "./case";
import { span, stageLabel } from "./format";
import { plain } from "./headline";
import { identity, type Held } from "./policy-system";
import { holder } from "./types";

export type Row = { id: string; name: string; from: string; value: string; why: string; look: string; sure: string; when: string };
/** mine: this person has the next step. */
export type Group = { key: string; title: string; mine: boolean; rows: Row[] };

const lookText = { quick: "Quick look", check: "Check key facts", read: "Read it all" };

/** Everyone's files, sorted by what this person has to do with them. The list and the file screen share it. */
export function queueOf(all: Held[], person: Person, settings: Settings): Group[] {
  const groups: Group[] = (
    person.role === "assistant"
      ? [["new", "New"], ["back", "Sent back to you"], ["ask", "Write to the broker"], ["pass", "Ready to pass on"], ["outside", "May be outside the rules"]]
      : [["flagged", "Confirm the decline"], ["decide", person.role === "underwriter" ? "Decide" : "Referred to you"]]
  ).map(([key, title]) => ({ key, title, mine: true, rows: [] }));
  groups.push({ key: "broker", title: "Waiting for the broker", mine: false, rows: [] }, { key: "others", title: "With someone else", mine: false, rows: [] }, { key: "closed", title: "Decided", mine: false, rows: [] });

  for (const h of all) {
    const { submission: s, state } = h;
    const v = viewOf(h, all, person, settings);
    const goesTo = v.route && `Goes to ${v.route.person.name}`;
    const flag = v.rules?.hits.find((x) => x.outcome === "decline")?.text;
    const reason = plain(state.triage?.summary ?? "");
    const mine = holder[state.stage] === person.role && state.stage !== "broker";
    let key = "others";
    let why: string = stageLabel[state.stage];
    if (state.stage === "closed") [key, why] = ["closed", `${state.final!.decision === "quote" ? "Quoted" : "Declined"} by ${state.final!.by}`];
    else if (state.stage === "broker") [key, why] = ["broker", v.open[0]?.title ?? "Asked"];
    else if (mine && person.role === "assistant") {
      if (!state.triage) [key, why] = ["new", state.replies.length ? "The broker's reply is in" : `${s.docs.length} ${s.docs.length === 1 ? "document" : "documents"}`];
      else if (state.handover?.back) [key, why] = ["back", state.handover.reason];
      else if (v.outcome === "ask") [key, why] = ["ask", v.open.length > 1 ? `${v.open[0].title}, and ${v.open.length - 1} more` : (v.open[0]?.title ?? v.rules?.hits.find((x) => x.outcome === "ask")?.text ?? reason)];
      else if (v.outcome === "decline") [key, why] = ["outside", flag ?? reason];
      else [key, why] = ["pass", goesTo!];
    } else if (mine) [key, why] = v.flagged ? ["flagged", flag ?? reason] : ["decide", state.handover?.reason ?? state.dispute?.text ?? (v.outcome === "ask" ? (v.open[0]?.title ?? reason) : v.outcome === "decline" ? (flag ?? reason) : v.outcome === "quote" ? "Fits the rules" : reason)];
    groups.find((g) => g.key === key)!.rows.push({
      id: s.id,
      name: identity(h).name || s.subject,
      from: `${s.broker.name}, ${s.broker.firm}`,
      value: v.facts.filter((f) => f.field === "total_value").at(-1)?.value ?? "",
      why,
      look: mine && v.confidence ? lookText[v.confidence.level] : "",
      sure: mine && v.confidence ? `${v.confidence.score}% sure` : "",
      when: `${span(Date.now() - Date.parse(s.received))} ago`,
    });
  }
  return groups.filter((g) => g.rows.length);
}

export const waitingFor = (groups: Group[]) => groups.filter((g) => g.mine).flatMap((g) => g.rows);
