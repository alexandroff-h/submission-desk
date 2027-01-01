import type { Role } from "../config/client";
import { agentMode } from "./agents";
import type { desk } from "./desk";
import { identity, type Held } from "./policy-system";
import { queueOf } from "./queue";
import { holderOf } from "./team";
import { threadOf } from "./thread";

/*
 * What the demo panel needs to know, beside the product. Server only: the panel
 * takes the types with `import type`.
 */
export type DemoPerson = { id: string; name: string; role: Role; away?: boolean; waiting: number };
export type DemoFile = {
  id: string;
  /** The insured's name, as the product shows it. */
  name: string;
  broker: { name: string; firm: string };
  /** Who has the next step now. Nobody while it waits for the broker, when it's decided, or when it's with a whole role. */
  holder: { id: string; name: string } | null;
  /** What the broker can do now. */
  can: "reply" | "disagree" | null;
  /** A made-up reply exists and no reply came yet. */
  sampleReply: boolean;
  /** The newest email from the desk to the broker. */
  last: { at: string; subject?: string; body: string; seconds?: number } | null;
  /** The agents haven't finished the first read, so an email can still be on its way. */
  reading: boolean;
};
export type DemoData = {
  closed: boolean;
  live: boolean;
  firstReply: boolean;
  person: string;
  chief: { id: string; name: string };
  team: DemoPerson[];
  files: DemoFile[];
  /** Files that no agent has read, in the order of the list. */
  unread: { id: string; name: string }[];
};

const nameOf = (h: Held) => identity(h).name || h.submission.subject;

export function demoOf(d: Awaited<ReturnType<typeof desk>>, closed: boolean): DemoData {
  const files = d.all.map((h): DemoFile => {
    const { submission: s, state } = h;
    const holder = state.stage === "closed" || state.stage === "broker" ? undefined : holderOf(state, d.team);
    const last = threadOf(h).findLast((m) => m.from === "desk");
    return {
      id: s.id,
      name: nameOf(h),
      broker: s.broker,
      holder: holder ? { id: holder.id, name: holder.name } : null,
      can: state.stage === "broker" ? "reply" : state.stage === "closed" && state.final?.decision === "decline" ? "disagree" : null,
      sampleReply: Boolean(s.sampleReply) && !state.replies.length,
      last: last ? { at: last.at, subject: last.subject, body: last.body, seconds: last.seconds } : null,
      reading: (state.stage === "arrived" || state.stage === "assistant") && !state.triage,
    };
  });
  const chief = d.team.find((p) => p.role === "chief")!;
  const unread = new Map(files.filter((f) => f.reading).map((f) => [f.id, f.name]));
  return {
    closed,
    live: agentMode() === "live",
    firstReply: d.settings.firstReply,
    person: d.person.id,
    chief: { id: chief.id, name: chief.name },
    team: d.team.map(({ id, name, role, away }) => ({ id, name, role, away, waiting: d.waiting(id) })),
    files,
    unread: queueOf(d.all, d.person, d.settings, d.team).flatMap((g) => g.rows).filter((r) => unread.has(r.id)).map(({ id }) => ({ id, name: unread.get(id)! })),
  };
}
