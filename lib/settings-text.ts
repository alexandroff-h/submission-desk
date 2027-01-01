import type { Settings } from "../config/guide";
import { money } from "./format";

/** What each value is called, in the words of the Rules page. */
export const settingLabel: Record<keyof Settings, string> = {
  redFlags: "Red-flag words",
  states: "States you insure",
  buildingFlags: "Building types you never insure",
  underwriterAuthority: "An underwriter may quote up to",
  seniorAuthority: "A senior underwriter may quote up to",
  oldestYearBuilt: "Any building from before",
  areaNeedingSprinklers: "No sprinklers in a building over",
  referClaims: "This many claims in five years",
  referClaimsTotal: "Claims that add up to more than",
  maxRevenue: "Yearly revenue above",
  maxLiabilityLimit: "A liability limit above",
  claimsHistoryDays: "Claims history older than",
  quickAt: "A quick look is enough from",
  readAt: "Read the whole file below",
  firstReply: "Answer and ask the broker automatically",
};
export const settingUnit: Partial<Record<keyof Settings, "$" | "sq ft" | "days" | "claims" | "%">> = { underwriterAuthority: "$", seniorAuthority: "$", areaNeedingSprinklers: "sq ft", referClaims: "claims", referClaimsTotal: "$", maxRevenue: "$", maxLiabilityLimit: "$", claimsHistoryDays: "days", quickAt: "%", readAt: "%" };

const show = (k: keyof Settings, v: Settings[keyof Settings]) => {
  if (typeof v === "boolean") return v ? "on" : "off";
  if (Array.isArray(v)) return v.join(", ") || "none";
  const unit = settingUnit[k];
  return unit === "$" ? money(v) : unit === "%" ? `${v}%` : unit ? `${v.toLocaleString("en-US")} ${unit}` : String(v);
};
/** A list says what came and went. A number says from what to what. */
const change = (k: keyof Settings, a: Settings[keyof Settings], b: Settings[keyof Settings]) => {
  if (!Array.isArray(a) || !Array.isArray(b)) return `${show(k, a)} to ${show(k, b)}`;
  const [now, was]: string[][] = [b.map(String), a.map(String)];
  const [plus, minus] = [now.filter((x) => !was.includes(x)), was.filter((x) => !now.includes(x))];
  return [plus.length && `added ${plus.join(", ")}`, minus.length && `removed ${minus.join(", ")}`].filter(Boolean).join(", ");
};
const sameSet = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);
/** The order of a list means nothing, so it isn't a change. */
export const describeChanges = (a: Settings, b: Settings) =>
  (Object.keys(settingLabel) as (keyof Settings)[]).filter((k) => !sameSet(a[k], b[k])).map((k) => `${settingLabel[k]}: ${change(k, a[k], b[k])}`);
