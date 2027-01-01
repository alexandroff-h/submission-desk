"use client";
import { useRouter } from "next/navigation";
import { useImperativeHandle, useRef, useState } from "react";
import { focusOn } from "@/app/components/focus";
import { setProgress, setWorking, stepText } from "@/app/components/reading";
import { send } from "@/app/components/send";
import { stepNames } from "@/lib/types";

/** What a clean start needs of a run. */
export type Reading = { /** Sends no more steps, waits for the ones on their way, and forgets what the run said. */ stop: () => Promise<void> };

/** Runs the three agents on every unread file, three files at a time. The rows in the product show how far it is. */
export function ReadAll({ ids, ref }: { ids: string[]; ref: React.Ref<Reading> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef<Promise<unknown>>(null);
  const stopped = useRef(false);
  useImperativeHandle(ref, () => ({
    async stop() {
      stopped.current = true;
      await running.current;
      setError("");
      setProgress("");
    },
  }), []);
  async function go() {
    if (running.current) return;
    stopped.current = false;
    let done = 0;
    setProgress(`Reading and checking ${ids.length} files`);
    setBusy(true);
    setError("");
    const queue = [...ids];
    let failure = "";
    const worker = async () => {
      for (let id = queue.shift(); id && !failure && !stopped.current; id = queue.shift()) {
        for (const step of stepNames) {
          if (stopped.current) break;
          setWorking(id, stepText[step]);
          const r = await send(`/api/cases/${id}/run`, { step });
          if (r.error) {
            failure = r.error;
            break;
          }
        }
        router.refresh();
        setWorking(id, null);
        if (!failure && !stopped.current) setProgress(`${++done} of ${ids.length} checked`);
      }
    };
    await (running.current = Promise.all([worker(), worker(), worker()]));
    running.current = null;
    setBusy(false);
    if (stopped.current) return;
    setError(failure);
    setProgress(failure ? "" : ids.length === 1 ? "The file is ready" : `All ${ids.length} files are ready`);
    if (!failure) focusOn("#main h1");
  }
  // It stays in place with nothing unread, so a run that goes on keeps its button and its error.
  if (!ids.length && !busy && !error) return null;
  return (
    <section>
      <h2>Unread emails</h2>
      <button className="demo-btn demo-main" onClick={go} aria-disabled={busy}>{busy ? "Reading and checking" : ids.length === 1 ? "Read it" : `Read all ${ids.length}`}</button>
      {error && <p className="demo-error" role="alert">{error}</p>}
      <p className="demo-soft">With a real inbox this starts by itself when an email arrives. Here it waits for you, to save AI credit.</p>
    </section>
  );
}
