"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { focusOn } from "./focus";
import { send } from "./send";

export function NewSubmission() {
  const router = useRouter();
  const [error, setError] = useState<{ text: string; at?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Ties a field to its own message. */
  const about = (id: string) => ({ id, name: id, "aria-invalid": error?.at === id, "aria-describedby": error?.at === id ? `${id}-error` : undefined });
  const wrong = (id: string) => error?.at === id && <p className="error" role="alert" id={`${id}-error`}>{error.text}</p>;
  return (
    <form
      className="block"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        const r = await send<{ id: string }>("/api/cases", new FormData(e.currentTarget));
        if (r.error !== undefined) {
          setError({ text: r.error, at: r.field });
          setBusy(false);
          if (r.field) focusOn(`#${r.field}`);
        } else router.push(`/case/${r.data.id}`);
      }}
    >
      <div className="f"><label htmlFor="name">Broker's name</label><input {...about("name")} autoComplete="off" />{wrong("name")}</div>
      <div className="f"><label htmlFor="firm">Broker's firm</label><input {...about("firm")} autoComplete="off" />{wrong("firm")}</div>
      <div className="f"><label htmlFor="subject">Subject of the mail</label><input {...about("subject")} autoComplete="off" />{wrong("subject")}</div>
      <div className="f"><label htmlFor="note">Covering note</label><textarea {...about("note")} rows={7} />{wrong("note")}</div>
      <div className="f"><label htmlFor="files">Files</label><input id="files" name="files" type="file" multiple accept=".pdf,.xlsx,.csv,.txt" /><p className="note">Up to six files, 4 MB together.</p></div>
      {error && !error.at && <p className="error" role="alert">{error.text}</p>}
      <div><button className="btn main" aria-disabled={busy}>{busy ? "Reading the files" : "Add it"}</button></div>
    </form>
  );
}
