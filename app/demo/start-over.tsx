"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { focusOn } from "@/app/components/focus";
import { Failed, usePost } from "./use-post";

export function StartOver({ away, stop }: { away: () => void; /** Ends a run that would go on reading the fresh files. */ stop: () => Promise<void> }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const { busy, failed, post } = usePost();
  const [stopping, setStopping] = useState(false);
  const clearing = stopping || busy !== "";
  const clear = async () => {
    if (clearing) return;
    setStopping(true);
    await stop();
    setStopping(false);
    await post("reset", "/api/reset", {}, () => {
      setAsking(false);
      away();
      router.push("/");
      router.refresh();
      focusOn("#main h1");
    });
  };
  return (
    <section>
      <h2 className="demo-sr">Start over</h2>
      {asking ? (
        <div role="group" aria-label="Start over">
          <p>This clears your decisions, records and added emails.</p>
          <button className="demo-btn demo-main" autoFocus aria-disabled={clearing} onClick={() => void clear()}>{clearing ? "Clearing" : "Clear and start over"}</button>
          <Failed at="reset" failed={failed} />
          <button className="demo-link" onClick={() => { setAsking(false); focusOn("#demo-reset"); }}>Keep everything</button>
        </div>
      ) : <button className="demo-btn" id="demo-reset" onClick={() => setAsking(true)}>Start over</button>}
    </section>
  );
}
