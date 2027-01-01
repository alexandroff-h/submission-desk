"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { focusOn } from "./focus";
import { Key } from "./key";
import { send } from "./send";

/** One press for a list of red-flag declines. A person still makes each decision, and each gets its own record. */
export function ConfirmAll({ ids }: { ids: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const r = await send("/api/confirm", { ids });
    setError(r.error ?? "");
    router.refresh();
    setBusy(false);
    if (!r.error) focusOn("#main h1");
  };
  return (
    <>
      <button className="btn main" aria-keyshortcuts="n" aria-disabled={busy} onClick={go}>{ids.length === 1 ? "Confirm the decline" : `Confirm ${ids.length} declines`}<Key k="n" /></button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
