import type { Outcome } from "../config/guide";
import type { Stage } from "./types";

/** A person may leave the full stop out. The next sentence needs it. */
export const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
export const money = (n: number) => "$" + n.toLocaleString("en-US");
export const outcomeLabel: Record<Outcome, string> = { quote: "Quote", refer: "Refer", ask: "Ask the broker", decline: "Decline" };
export const stageLabel: Record<Stage, string> = {
  arrived: "New",
  assistant: "Being checked",
  broker: "Waiting for the broker",
  underwriter: "With an underwriter",
  senior: "With a senior underwriter",
  chief: "With the Chief Underwriting Officer",
  closed: "Decided",
};

/** "2 h 10 min". Days above 48 hours. */
export function span(ms: number) {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 && h < 10 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
}
export const between = (a: string, b: string) => span(Date.parse(b) - Date.parse(a));
/** Always in UTC and labelled, so the record reads the same for everyone. */
export const stamp = (iso: string) => `${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(iso))} UTC`;
