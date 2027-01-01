import { cookies } from "next/headers";
import { staff, type Member, type Person } from "../config/client";
import { getSettings } from "./store";
import { workspace } from "./workspace";

export const PERSON_COOKIE = "person";
/** STAND-IN for sign-in: the visitor picks whose desk to sit at. Someone who has left the team is the first on the list again. */
export async function currentPerson(): Promise<Person> {
  const { settings, team } = await getSettings(await workspace());
  return pickPerson(staff(settings, team), (await cookies()).get(PERSON_COOKIE)?.value);
}
export const pickPerson = <M extends Member>(team: M[], id: string | undefined) => team.find((p) => p.id === id) ?? team[0];
