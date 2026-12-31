import type { Settings } from "./guide";

/** The client and the people on screen. Tarnfield is the brief's fictional client. The people are made up. */
export const client = {
  name: "Tarnfield Commercial Insurance",
  short: "Tarnfield",
  product: "Submission desk",
  todayFirstResponse: "three working days",
};

export type Role = "assistant" | "underwriter" | "senior" | "chief";
export type Person = { id: string; name: string; role: Role; title: string; authority: number };

/** Authority is the largest total insured value a person may quote. The limits are Dana Whitfield's. */
export const people: Person[] = [
  { id: "nora", name: "Nora Pell", role: "assistant", title: "Underwriting assistant", authority: 0 },
  { id: "owen", name: "Owen Marsh", role: "underwriter", title: "Underwriter", authority: 10_000_000 },
  { id: "ruth", name: "Ruth Calder", role: "senior", title: "Senior underwriter", authority: 50_000_000 },
  { id: "grant", name: "Grant Ellery", role: "chief", title: "Chief Underwriting Officer", authority: Number.MAX_SAFE_INTEGER },
];
export const personById = (id: string | undefined) => people.find((p) => p.id === id) ?? people[0];
export const roleTitle: Record<Role, string> = { assistant: "underwriting assistant", underwriter: "underwriter", senior: "senior underwriter", chief: "Chief Underwriting Officer" };
/** The people with the limits that are set on the Rules page. */
export const staff = (s: Settings): Person[] => people.map((p) => (p.role === "underwriter" ? { ...p, authority: s.underwriterAuthority } : p.role === "senior" ? { ...p, authority: s.seniorAuthority } : p));
/** Who takes a file that this person can't or won't decide: the next person up whose authority covers it. */
export const nextUp = (from: Person, totalValue: number, s: Settings) => {
  const all = staff(s);
  return all.slice(all.findIndex((p) => p.id === from.id) + 1).find((p) => p.role !== "assistant" && p.authority >= totalValue);
};
