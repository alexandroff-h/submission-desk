import { roles, type Member, type Role } from "../config/client";
import type { Held } from "./policy-system";
import { holder, type CaseState } from "./types";

/** The files on someone's desk now. A file that waits for the broker is on nobody's. */
export const openFiles = (all: Held[], id: string) => all.filter(({ state }) => state.assignee === id && state.stage !== "closed" && state.stage !== "broker").length;

/** Whoever has this file. Nobody when it was never given to one person, or when that person has left. */
export const holderOf = <M extends Member>(state: CaseState, team: M[]): M | undefined => team.find((p) => p.id === state.assignee && p.role === holder[state.stage]);

/** True when this person has the next step: the file is theirs, or it's with their role and nobody has it yet. */
export const isTheirs = (state: CaseState, person: Member, team: Member[]) => holder[state.stage] === person.role && (holderOf(state, team)?.id ?? person.id) === person.id;

/**
 * Who gets the next file for this role: the one with the fewest open files, and
 * the first on the list when two have as many. When everyone in the role is
 * away, it goes to the next role up, which may decide it too.
 */
export function freest<M extends Member>(role: Role, team: M[], all: Held[], except?: string): M | undefined {
  const from = roles.indexOf(role);
  const order = role === "assistant" ? [role] : roles.slice(from);
  const free = order.map((r) => team.filter((p) => p.role === r && !p.away && p.id !== except)).find((x) => x.length);
  const pool = free ?? team.filter((p) => p.role === role && p.id !== except);
  return pool.reduce<M | undefined>((best, p) => (!best || openFiles(all, p.id) < openFiles(all, best.id) ? p : best), undefined);
}
