"use client";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { focusOn } from "@/app/components/focus";
import { FilesField } from "./files";
import { Failed, usePost } from "./use-post";

/** Sends an email as a broker would. The case screen then starts the agents by itself. */
export function NewEmail({ live, path, onFile }: { live: boolean; path: string; onFile: boolean }) {
  const router = useRouter();
  const { busy, failed, post } = usePost();
  const heading = useRef<HTMLHeadingElement>(null);

  const add = async (at: string, body: FormData) => {
    // The new page takes the pressed button away, so the keyboard moves to the heading first. A drawer then hands it back to Show.
    // The panel is part of the layout, which a new page alone doesn't load again.
    const failure = await post<{ id: string }>(at, "/api/cases", body, ({ id }) => { heading.current?.focus(); router.push(`/case/${id}`); router.refresh(); });
    if (failure?.field) focusOn(`#demo-${failure.field}`);
  };
  const ready = (field: "sample" | "flagged") => {
    const body = new FormData();
    body.set(field, "1");
    void add(field, body);
  };
  /** Ties a field to its own message. */
  const about = (name: string) => ({ id: `demo-${name}`, name, "aria-invalid": failed?.field === name, "aria-describedby": failed?.field === name ? `demo-${name}-error` : undefined });
  const wrong = (name: string) => failed?.field === name && <p className="demo-error" role="alert" id={`demo-${name}-error`}>{failed.text}</p>;

  const title = <h2 ref={heading} tabIndex={-1}>Send an email as a broker</h2>;
  const choices = (
    <>
      <button className="demo-btn demo-main" aria-disabled={busy !== ""} onClick={() => ready("sample")}>{busy === "sample" ? "Sending" : "Bakery, with things missing"}</button>
      <Failed at="sample" failed={failed} />
      <button className="demo-btn" aria-disabled={busy !== ""} onClick={() => ready("flagged")}>{busy === "flagged" ? "Sending" : "Display company with a red flag"}</button>
      <Failed at="flagged" failed={failed} />
      {live ? <details>
        <summary>Write your own</summary>
        <form noValidate onSubmit={(e) => { e.preventDefault(); void add("own", new FormData(e.currentTarget)); }}>
          <div className="demo-field"><label htmlFor="demo-name">Broker&apos;s name</label><input {...about("name")} autoComplete="off" />{wrong("name")}</div>
          <div className="demo-field"><label htmlFor="demo-firm">Broker&apos;s firm</label><input {...about("firm")} autoComplete="off" />{wrong("firm")}</div>
          <div className="demo-field"><label htmlFor="demo-subject">Subject</label><input {...about("subject")} autoComplete="off" />{wrong("subject")}</div>
          <div className="demo-field"><label htmlFor="demo-note">Message</label><textarea {...about("note")} rows={5} />{wrong("note")}</div>
          <FilesField id="demo-files" live={live} />
          <button className="demo-btn" aria-disabled={busy !== ""}>{busy === "own" ? "Sending" : "Send"}</button>
          <Failed at="own" failed={failed} />
        </form>
      </details> : <p>Writing your own needs an API key.</p>}
    </>
  );
  return (
    <section>
      {onFile ? <details key={path}><summary>{title}</summary>{choices}</details> : <>{title}{choices}</>}
    </section>
  );
}
