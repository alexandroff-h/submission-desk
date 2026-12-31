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
};
export const settingUnit: Partial<Record<keyof Settings, "$" | "sq ft" | "days" | "claims" | "%">> = { underwriterAuthority: "$", seniorAuthority: "$", areaNeedingSprinklers: "sq ft", referClaims: "claims", referClaimsTotal: "$", maxRevenue: "$", maxLiabilityLimit: "$", claimsHistoryDays: "days", quickAt: "%", readAt: "%" };

const show = (k: keyof Settings, v: Settings[keyof Settings]) => {
  if (Array.isArray(v)) return v.join(", ") || "none";
  const unit = settingUnit[k];
  return unit === "$" ? money(v) : unit === "%" ? `${v}%` : unit ? `${v.toLocaleString("en-US")} ${unit}` : String(v);
};
export const describeChanges = (a: Settings, b: Settings) =>
  (Object.keys(settingLabel) as (keyof Settings)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${settingLabel[k]}: ${show(k, a[k])} to ${show(k, b[k])}`);
