"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { focusOn } from "./focus";
import { send } from "./send";

export function Approve({ version }: { version: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const r = await send("/api/approve", { version });
    setError(r.error ?? "");
    setBusy(false);
    if (r.error) return;
    router.refresh();
    focusOn("#approval h2");
  };
  return (
    <>
      <button className="btn main" aria-disabled={busy} onClick={go}>Approve the agents</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
