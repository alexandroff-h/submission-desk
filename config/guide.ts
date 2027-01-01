import { z } from "zod";

/**
 * The rules. Dana Whitfield, Head of Underwriting Operations, confirmed their
 * shape and some of them. The rest is our assumption, and says so.
 * `defaults` is where a new workspace starts. The Chief Underwriting Officer
 * can change every value on the Rules page. The triage agent reads the rules as
 * sentences, and lib/rules.ts applies the same values in plain code, so an agent
 * that goes softer than the rules is caught.
 */

const amount = z.number().int("Use whole numbers.").min(0, "Use a number above zero.").max(10_000_000_000, "That number is too large.");
const words = z.array(z.string().trim().toLowerCase().min(3, "Use words of at least three letters.").max(40)).max(40);
export const Settings = z
  .object({
    redFlags: words,
    states: z.array(z.string()).min(1, "Pick at least one state."),
    buildingFlags: words,
    underwriterAuthority: amount,
    seniorAuthority: amount,
    oldestYearBuilt: amount.max(2100, "Use a year."),
    areaNeedingSprinklers: amount,
    referClaims: amount,
    referClaimsTotal: amount,
    maxRevenue: amount,
    maxLiabilityLimit: amount,
    claimsHistoryDays: amount.min(1, "Use at least one day."),
    quickAt: amount.max(100, "Use 100 at most."),
    readAt: amount.max(100, "Use 100 at most."),
    firstReply: z.boolean().default(true),
  })
  .refine((s) => s.seniorAuthority > s.underwriterAuthority, "A senior's limit has to be above an underwriter's.")
  .refine((s) => s.quickAt > s.readAt, "The quick look has to start above the full read.");
export type Settings = z.infer<typeof Settings>;

export const defaults: Settings = {
  redFlags: ["firework", "pyrotechnic", "explosive"],
  states: ["OH", "IN", "MI", "KY", "PA", "IL"],
  buildingFlags: ["wood", "timber"],
  underwriterAuthority: 10_000_000,
  seniorAuthority: 50_000_000,
  oldestYearBuilt: 1960,
  areaNeedingSprinklers: 20_000,
  referClaims: 3,
  referClaimsTotal: 100_000,
  maxRevenue: 50_000_000,
  maxLiabilityLimit: 2_000_000,
  claimsHistoryDays: 90,
  quickAt: 90,
  readAt: 70,
  firstReply: true,
};

export const stateNames: Record<string, string> = Object.fromEntries(
  "AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming"
    .split(",")
    .map((x) => [x.slice(0, 2), x.slice(3)]),
);

const usd = (n: number) => "$" + n.toLocaleString("en-US");
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? "none"));

/** What a guideline leads to. "ask" means the broker has to answer something first. */
export type Outcome = "quote" | "refer" | "ask" | "decline";
export type Guideline = { id: string; group: "Appetite" | "Value" | "Buildings" | "Claims" | "Liability" | "Documents"; outcome: Outcome; from: "Dana" | "assumed"; text: string };

export const makeGuide = (s: Settings): Guideline[] => [
  { id: "A1", group: "Appetite", outcome: "quote", from: "assumed", text: "Industries we insure: light manufacturing (making or finishing solid goods, such as metal, plastic or textile parts), printing, food processing, furniture, storage, wholesale, offices, shops and hotels." },
  { id: "A2", group: "Appetite", outcome: "quote", from: "assumed", text: `States we insure: ${list(s.states.map((c) => stateNames[c] ?? c))}.` },
  { id: "A3", group: "Appetite", outcome: "quote", from: "assumed", text: `Building types we insure: masonry, steel frame, insulated steel panel and reinforced concrete. Never: ${list(s.buildingFlags)}.` },
  { id: "D1", group: "Appetite", outcome: "decline", from: "assumed", text: `Suggest a decline when the industry, a state or a building type is not listed in A1, A2 or A3. Anything to do with these is never in the appetite, by any name, in any season and any quantity: ${list(s.redFlags)}. A document that only says there is none doesn't count. Quoting anyway is an exception, so it has to be referred, whatever its size.` },
  { id: "R1", group: "Value", outcome: "refer", from: "Dana", text: `Refer a total insured value above ${usd(s.underwriterAuthority)} to a senior underwriter.` },
  { id: "R6", group: "Value", outcome: "refer", from: "Dana", text: `Refer a total insured value above ${usd(s.seniorAuthority)} to the Chief Underwriting Officer.` },
  { id: "R2", group: "Buildings", outcome: "refer", from: "assumed", text: `Refer any location built before ${s.oldestYearBuilt} to a senior underwriter.` },
  { id: "R3", group: "Buildings", outcome: "refer", from: "assumed", text: `Refer any location over ${s.areaNeedingSprinklers.toLocaleString("en-US")} sq ft that has no sprinklers to a senior underwriter.` },
  { id: "R4", group: "Claims", outcome: "refer", from: "assumed", text: `Refer ${s.referClaims} or more claims in five years, or claims that add up to more than ${usd(s.referClaimsTotal)}, to a senior underwriter.` },
  { id: "K1", group: "Claims", outcome: "ask", from: "Dana", text: `Ask the broker for five years of claims history, issued in the ${s.claimsHistoryDays} days before the submission arrived, when there is none or it is older. A promise to send it later does not count.` },
  { id: "R5", group: "Liability", outcome: "refer", from: "assumed", text: `Refer yearly revenue above ${usd(s.maxRevenue)}, or a requested liability limit above ${usd(s.maxLiabilityLimit)} per claim, to a senior underwriter.` },
  { id: "K2", group: "Documents", outcome: "ask", from: "Dana", text: "Ask the broker when the year built, floor area, construction or sprinklers are missing for any location, or when an address names no state." },
  { id: "K3", group: "Documents", outcome: "ask", from: "Dana", text: "Ask the broker which is right when two documents in the same submission disagree on a figure or a building detail, such as the building value on the form and on the schedule. Don't pick a side." },
  { id: "K4", group: "Documents", outcome: "ask", from: "assumed", text: "Ask for a letter naming the broker when another broker has sent the same business." },
  { id: "K5", group: "Documents", outcome: "ask", from: "assumed", text: `Ask the broker when the documents mention one of these and don't say whether the business makes, sells, stores, moves or uses it: ${list(s.redFlags)}.` },
  { id: "Q1", group: "Documents", outcome: "quote", from: "assumed", text: "Quote when the industry, states and building types are in the appetite and nothing else in this guide applies." },
];
