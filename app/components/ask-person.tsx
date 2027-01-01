"use client";
import { useState } from "react";
import { focusOn } from "./focus";
import { send } from "./send";

export function AskPerson({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  if (done) return <p className="done" id="done" role="status" tabIndex={-1}><b>Thank you. A person has your files now.</b> They write to you if anything is still missing.</p>;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const r = await send(`/api/cases/${id}/check`, { text: String(new FormData(e.currentTarget).get("text") ?? "") });
        setBusy(false);
        setError(r.error ?? "");
        if (r.error === undefined) { setDone(true); focusOn("#done"); }
      }}
    >
      <div className="f"><label htmlFor="text">Where is the answer? <span className="soft">You can leave this empty</span></label><textarea id="text" name="text" rows={3} maxLength={1000} /></div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="btn main" aria-disabled={busy}>Ask a person</button></div>
    </form>
  );
}
