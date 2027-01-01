"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CaseView } from "@/lib/case";
import { stepNames, type Receipt } from "@/lib/types";
import { focusOn } from "./focus";
import { send } from "./send";

type Sent = { id: string; to: string; replies: Receipt[]; read: boolean; /** The agents are comparing it with the rules. */ checking?: boolean; error: string };

/** A broker's mail, and the reply the broker gets. */
export function NewSubmission({ live, on }: { live: boolean; on: boolean }) {
  const [error, setError] = useState<{ text: string; at?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const started = useRef(0);

  const post = async (body: FormData, to: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    started.current = Date.now();
    const r = await send<{ id: string }>("/api/cases", body);
    setBusy(false);
    if (r.error !== undefined) {
      setError({ text: r.error, at: r.field });
      if (r.field) focusOn(`#${r.field}`);
      return;
    }
    const { id } = r.data;
    setSent({ id, to, replies: [], read: false, error: "" });
    focusOn("#reply h2");
    const read = await send<CaseView>(`/api/cases/${id}/run`, { step: "reader" });
    const replies = read.data?.state.receipts ?? (await repliesTo(id));
    // A red-flag word can mean nothing, so the agents read it in its context before the broker hears about it.
    const flagged = on && read.data?.rules?.hits.some((h) => h.outcome === "decline");
    setSent((s) => (s?.id === id ? { ...s, replies, read: !flagged, checking: flagged, error: read.error ?? "" } : s));
    if (!flagged) return;
    let [rest, failed]: [Receipt[], string] = [replies, ""];
    for (const step of stepNames.slice(1)) {
      const r = await send<CaseView>(`/api/cases/${id}/run`, { step });
      if (r.error !== undefined) { failed = r.error; break; }
      rest = r.data.state.receipts ?? rest;
    }
    setSent((s) => (s?.id === id ? { ...s, replies: rest, read: true, checking: false, error: failed } : s));
  };

  // A long read answers the broker before it's done, so this looks in between.
  const waiting = sent && !sent.read && !sent.checking && !sent.replies.length ? sent.id : null;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      if (Date.now() - started.current < 44_000) return;
      const replies = await repliesTo(waiting);
      if (replies.length) setSent((s) => (s?.id === waiting && !s.read ? { ...s, replies } : s));
    }, 3000);
    return () => clearInterval(t);
  }, [waiting]);

  if (sent) return <Reply {...{ sent, on }} since={started.current} again={() => { setSent(null); focusOn("#main h1"); }} />;

  /** Ties a field to its own message. */
  const about = (id: string) => ({ id, name: id, "aria-invalid": error?.at === id, "aria-describedby": error?.at === id ? `${id}-error` : undefined });
  const wrong = (id: string) => error?.at === id && <p className="error" role="alert" id={`${id}-error`}>{error.text}</p>;
  return (
    <>
      <section className="block">
        <h2>Use a sample email</h2>
        <p>A bakery with two buildings. The application is a fillable form, and some things are missing.</p>
        <button className="btn main" aria-disabled={busy} onClick={() => { const f = new FormData(); f.set("sample", "1"); void post(f, "Paul Denner"); }}>Send the sample</button>
        <p style={{ marginTop: "1.25rem" }}>A display company whose files mention fireworks, which is a red flag.</p>
        <button className="btn" aria-disabled={busy} onClick={() => { const f = new FormData(); f.set("flagged", "1"); void post(f, "Dev Marlin"); }}>Send the red-flag sample</button>
      </section>
      <form
        className="block"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const body = new FormData(e.currentTarget);
          void post(body, String(body.get("name") ?? ""));
        }}
      >
        <h2>Or write your own</h2>
        {!live && <p className="warn">Your files are read and the first reply goes out. To find what's missing in them, the agents need an API key.</p>}
        <div className="f"><label htmlFor="name">Broker's name</label><input {...about("name")} autoComplete="off" />{wrong("name")}</div>
        <div className="f"><label htmlFor="firm">Broker's firm</label><input {...about("firm")} autoComplete="off" />{wrong("firm")}</div>
        <div className="f"><label htmlFor="subject">Subject</label><input {...about("subject")} autoComplete="off" />{wrong("subject")}</div>
        <div className="f"><label htmlFor="note">Message</label><textarea {...about("note")} rows={6} />{wrong("note")}</div>
        <div className="f"><label htmlFor="files">Files</label><input id="files" name="files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.txt" /><p className="note">PDFs, fillable forms, {live ? "scans, photos, " : ""}.xlsx, .csv and .txt. Up to six, 4 MB together.</p></div>
        {error && !error.at && <p className="error" role="alert">{error.text}</p>}
        <div className="actions"><button className="btn" aria-disabled={busy}>{busy ? "Sending" : "Send it"}</button></div>
      </form>
    </>
  );
}

const repliesTo = async (id: string): Promise<Receipt[]> => {
  const r = await fetch(`/api/cases/${id}/run`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  return r?.receipts ?? [];
};

function Reply({ sent, on, since, again }: { sent: Sent; on: boolean; since: number; again: () => void }) {
  const [now, setNow] = useState(since);
  const done = sent.read;
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [done]);
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const first = sent.replies[0];
  const asks = sent.replies.some((r) => r.on.length || r.files.length);
  return (
    <section className="block" id="reply">
      <p className="sr" role="status">{first ? "The reply to the broker went out." : done ? "The email was read." : ""}</p>
      <h2>{!on && done ? "No reply went out" : first ? (sent.replies.some((r) => r.flag) ? "The broker hears that it may not fit" : asks ? "The broker hears what's missing" : "The broker hears back") : "The email is in"}</h2>
      {!done && (
        <ol className="working" aria-live="polite">
          <li data-state="done"><span>Email received</span><span>Done</span></li>
          <li data-state={sent.checking ? "done" : "now"}><span>Reading it and checking for gaps</span><span aria-hidden={!sent.checking}>{sent.checking ? "Done" : `${seconds} s`}</span></li>
          {on && <li data-state={first ? "done" : "wait"}><span>Reply to {sent.to}</span><span>{first ? "Done" : "Next"}</span></li>}
          {sent.checking && <li data-state="now"><span>Reading the red flag in its context</span><span aria-hidden="true">{seconds} s</span></li>}
        </ol>
      )}
      {sent.replies.map((r) => (
        <article className="mail fade" key={r.at}>
          <p className="head"><b>{r.subject}</b><span>To {sent.to}{r.seconds !== undefined && `, ${r.seconds} ${r.seconds === 1 ? "second" : "seconds"} after the email came`}</span></p>
          <p className="sent">{r.body}</p>
        </article>
      ))}
      {done && !on && <p>The first reply is turned off on the Rules page.</p>}
      {done && sent.error && <p className="warn" role="alert">{sent.error}</p>}
      {done && (
        <>
          {first && <p className="note">{first.seconds === undefined && "The sample uses a saved answer, so this shows no time. "}Plain code wrote this from fixed sentences, and nobody approved it. {sent.replies.some((r) => r.flag) && "The decline itself waits for an underwriter. "}The demo sends nothing.</p>}
          <div className="actions"><Link className="btn main" href={`/case/${sent.id}`}>Open the file</Link><button className="btn" onClick={again}>Send another</button></div>
        </>
      )}
    </section>
  );
}
