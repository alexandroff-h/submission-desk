"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { send } from "./send";

export function ResetButton() {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  if (!asking) return <button className="link" onClick={() => setAsking(true)}>Start the demo over</button>;
  return (
    <div className="actions" role="group" aria-label="Start over">
      <p>This clears your decisions, records and added submissions.</p>
      <button className="btn" autoFocus onClick={async () => { const r = await send("/api/reset", {}); if (r.error) return setError(r.error); setAsking(false); router.refresh(); }}>Clear and start over</button>
      <button className="link" onClick={() => setAsking(false)}>Keep everything</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
