import { cache } from "react";
import { staff } from "../config/client";
import { currentPerson } from "./person";
import { getSettings, loadAll } from "./store";
import { isTheirs } from "./team";
import { workspace } from "./workspace";

/** What every page needs. The header and the page share one load. */
export const desk = cache(async () => {
  const ws = await workspace();
  const [all, { settings, team: members, log, approvals = [] }, person] = await Promise.all([loadAll(ws), getSettings(ws), currentPerson()]);
  const team = staff(settings, members);
  /** The files that wait for each person, with the new ones that anyone in the role can start. */
  const waiting = (id: string) => all.filter(({ state }) => state.stage !== "closed" && state.stage !== "broker" && isTheirs(state, team.find((p) => p.id === id)!, team)).length;
  return { ws, all, settings, team, log, approvals, person, waiting };
});
