"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Letter } from "@/app/components/letter";
import type { DemoFile } from "@/lib/demo";
import { firstName } from "@/lib/headline";
import type { Receipt } from "@/lib/types";
import { FilesField } from "./files";
import { Failed, usePost } from "./use-post";

/** Plays the broker of the open file: what they can send now, and the newest email they got. */
export function Broker({ file, live, firstReply, onCase }: { file: DemoFile; live: boolean; firstReply: boolean; /** The case screen is open, so the agents are at work on an unread file. */ onCase: boolean }) {
  const router = useRouter();
  const { busy, failed, post } = usePost();
  const heading = useRef<HTMLHeadingElement>(null);
  const url = `/api/cases/${file.id}/reply`;
  const first = firstName(file.broker.name);

  // A long read answers the broker before it's done, so this looks in between.
  const waiting = onCase && firstReply && file.reading && !file.last;
  const [got, setGot] = useState<Receipt | null>(null);
  useEffect(() => {
    if (!waiting || got) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/cases/${file.id}/run`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      const newest: Receipt | undefined = r?.receipts?.at(-1);
      if (newest) setGot(newest);
    }, 1500);
    return () => clearInterval(t);
  }, [waiting, got, file.id]);
  const mail = file.last ?? (file.reading ? got : null);

  // The button or form goes once the answer is in, so the keyboard moves to the heading first.
  const answer = (at: string, form: FormData) => void post(at, url, form, () => { heading.current?.focus(); router.refresh(); });
  const write = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    answer("write", new FormData(e.currentTarget));
  };
  const sample = () => {
    const form = new FormData();
    form.set("sample", "1");
    answer("sample", form);
  };

  return (
    <section>
      <h2 ref={heading} tabIndex={-1}>{file.broker.name}, the broker <span>{file.broker.firm}</span></h2>
      {file.can === "reply" && (
        <>
          {file.sampleReply && (
            <>
              <p>{first} answers when you press this.</p>
              <button className="demo-btn demo-main" aria-disabled={busy !== ""} onClick={sample}>{busy === "sample" ? "Sending" : `Send ${first}'s answer`}</button>
              <Failed at="sample" failed={failed} />
            </>
          )}
          {live ? (
            <details>
              <summary>Write a reply</summary>
              <form onSubmit={write}>
                <div className="demo-field"><label htmlFor="demo-reply">Message</label><textarea id="demo-reply" name="note" rows={5} /></div>
                <FilesField id="demo-reply-files" live />
                <button className={file.sampleReply ? "demo-btn" : "demo-btn demo-main"} aria-disabled={busy !== ""}>{busy === "write" ? "Sending" : "Send"}</button>
                <Failed at="write" failed={failed} />
              </form>
            </details>
          ) : <p>Writing your own needs an API key.</p>}
        </>
      )}
      {file.can === "disagree" && (
        <details>
          <summary>Disagree with the decline</summary>
          <form onSubmit={write}>
            <div className="demo-field"><label htmlFor="demo-disagree">Message</label><textarea id="demo-disagree" name="note" rows={5} /></div>
            <button className="demo-btn demo-main" aria-disabled={busy !== ""}>{busy === "write" ? "Sending" : "Send"}</button>
            <Failed at="write" failed={failed} />
          </form>
        </details>
      )}
      {file.can === null && <p>Nothing to answer now.</p>}
      {(mail || waiting) && (
        <>
          <h3>Newest email to {first}</h3>
          {mail ? (
            <>
              {mail.subject && <p className="demo-subject">{mail.subject}</p>}
              {mail.seconds !== undefined && <p className="demo-soft">{mail.seconds} {mail.seconds === 1 ? "second" : "seconds"} after their email</p>}
              <div className="demo-mail" tabIndex={0} role="group" aria-label={`Newest email to ${first}`}><Letter body={mail.body} id={file.id} /></div>
            </>
          ) : <p role="status">On its way</p>}
          <p className="demo-soft">No email is really sent.</p>
        </>
      )}
    </section>
  );
}
