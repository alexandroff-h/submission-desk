import type { Settings } from "./guide";

/** The client and the people on screen. Tarnfield is the brief's fictional client. The people are made up. */
export const client = {
  name: "Tarnfield Commercial Insurance",
  short: "Tarnfield",
  product: "Submission desk",
  todayFirstResponse: "three working days",
};

/** From the least authority to the most. */
export const roles = ["assistant", "underwriter", "senior", "chief"] as const;
export type Role = (typeof roles)[number];
/** away: new files go to the others. */
export type Member = { id: string; name: string; role: Role; away?: boolean };
export type Person = Member & { title: string; authority: number };

/** Where the team starts. The Chief Underwriting Officer changes it on the Team page, so another client needs no code for this. */
export const team: Member[] = [
  { id: "nora", name: "Nora Pell", role: "assistant" },
  { id: "ben", name: "Ben Ashby", role: "assistant" },
  { id: "owen", name: "Owen Marsh", role: "underwriter" },
  { id: "priya", name: "Priya Nair", role: "underwriter" },
  { id: "ruth", name: "Ruth Calder", role: "senior" },
  { id: "hugh", name: "Hugh Lennox", role: "senior" },
  { id: "grant", name: "Grant Ellery", role: "chief" },
];

export const roleTitle: Record<Role, string> = { assistant: "underwriting assistant", underwriter: "underwriter", senior: "senior underwriter", chief: "Chief Underwriting Officer" };
/** The role in the plural, for a list of people. */
export const roleGroup: Record<Role, string> = { assistant: "Assistants", underwriter: "Underwriters", senior: "Senior underwriters", chief: "Chief Underwriting Officer" };

/** The largest total insured value that someone in this role may quote. The limits are Dana Whitfield's, and the Rules page can change them. */
export const limitOf = (role: Role, s: Settings) => ({ assistant: 0, underwriter: s.underwriterAuthority, senior: s.seniorAuthority, chief: Number.MAX_SAFE_INTEGER })[role];
/** The team with titles and limits. */
export const staff = (s: Settings, members: Member[] = team): Person[] => members.map((m) => ({ ...m, title: roleTitle[m.role].replace(/^./, (c) => c.toUpperCase()), authority: limitOf(m.role, s) }));
/** The role that takes a file which this one can't or won't decide: the next one up whose limit covers it. */
export const nextRole = (from: Role, totalValue: number, s: Settings): Role | undefined => roles.slice(Math.max(1, roles.indexOf(from) + 1)).find((r) => limitOf(r, s) >= totalValue);
