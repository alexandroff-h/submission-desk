"use client";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { stepNames, type StepName } from "@/lib/types";
import { focusOn } from "./focus";
import { Key } from "./key";
import { send } from "./send";

/** Which row is being worked on. Shared, because the button and the rows sit far apart. */
let working: Record<string, string> = {};
const listeners = new Set<() => void>();
const setWorking = (id: string, text: string | null) => {
  working = { ...working };
  if (text) working[id] = text;
  else delete working[id];
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const none = {};
/** How far "Read and check all" is, in words. Kept outside the button, because the button goes away at the end. */
let progress = "";
const setProgress = (text: string) => { progress = text; listeners.forEach((l) => l()); };
export const PrepareProgress = () => <p className="sr" role="status">{useSyncExternalStore(subscribe, () => progress, () => "")}</p>;

export const stepText: Record<StepName, string> = { reader: "Reading the documents", checker: "Checking for gaps and other brokers", triage: "Comparing with your rules" };

export function RowStatus({ id, children }: { id: string; children: React.ReactNode }) {
  const now = useSyncExternalStore(subscribe, () => working, () => none as typeof working)[id];
  return <p key={now ?? "rest"} className="fade">{now ?? children}</p>;
}

/** Runs the three agents on every new submission, three files at a time. */
export function PrepareAll({ ids }: { ids: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go() {
    if (busy) return;
    let done = 0;
    setProgress(`Reading and checking ${ids.length} files`);
    setBusy(true);
    setError("");
    const queue = [...ids];
    let failure = "";
    const worker = async () => {
      for (let id = queue.shift(); id && !failure; id = queue.shift()) {
        for (const step of stepNames) {
          setWorking(id, stepText[step]);
          const r = await send(`/api/cases/${id}/run`, { step });
          if (r.error) {
            failure = r.error;
            break;
          }
        }
        router.refresh();
        setWorking(id, null);
        if (!failure) setProgress(`${++done} of ${ids.length} checked`);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setError(failure);
    setBusy(false);
    setProgress(failure ? "" : ids.length === 1 ? "The file is ready" : `All ${ids.length} files are ready`);
    if (!failure) focusOn("#main h1");
  }
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn main" aria-keyshortcuts="n" onClick={go} aria-disabled={busy}>{busy ? "Reading and checking" : ids.length === 1 ? "Read and check it" : `Read and check all ${ids.length}`}{!busy && <Key k="n" />}</button>
    </>
  );
}
