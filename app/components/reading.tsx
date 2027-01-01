"use client";
import { useSyncExternalStore } from "react";
import type { StepName } from "@/lib/types";

/** Which row is being worked on. Shared, because what starts the reading sits far from the rows. */
let working: Record<string, string> = {};
const listeners = new Set<() => void>();
export const setWorking = (id: string, text: string | null) => {
  working = { ...working };
  if (text) working[id] = text;
  else delete working[id];
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const none = {};
/** How far the reading of all unread files is, in words. Kept outside what starts it, so the list can say it. */
let progress = "";
export const setProgress = (text: string) => { progress = text; listeners.forEach((l) => l()); };
export const ReadingProgress = () => <p className="sr" role="status">{useSyncExternalStore(subscribe, () => progress, () => "")}</p>;

export const stepText: Record<StepName, string> = { reader: "Reading the documents", checker: "Checking for gaps and other brokers", triage: "Comparing with your rules" };

export function RowStatus({ id, children }: { id: string; children: React.ReactNode }) {
  const now = useSyncExternalStore(subscribe, () => working, () => none as typeof working)[id];
  return <p key={now ?? "rest"} className="fade">{now ?? children}</p>;
}
