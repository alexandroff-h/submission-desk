import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AskPerson } from "@/app/components/ask-person";
import { client } from "@/config/client";
import { desk } from "@/lib/desk";
import { DISPUTE } from "@/lib/receipt";

export const metadata: Metadata = { title: "Ask a person to check" };

/** What the broker sees behind the link in an automatic message. It shows nothing that the message didn't say. */
export default async function AskPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ all }, { id }] = await Promise.all([desk(), params]);
  const self = all.find((h) => h.submission.id === id);
  if (!self) notFound();
  const { submission: sub, state } = self;
  const open = state.stage === "broker" && state.asked;
  return (
    <div className="page narrow outside">
      <p className="brand">{client.name}</p>
      <section className="block" id="ask">
        <h1>{open ? "Ask a person to check" : "Nothing to check here"}</h1>
        {open ? (
          <>
            <p>About: {sub.subject}. If your files already have the answer, a person here will look.</p>
            <details><summary>What we asked</summary><p className="sent">{open.body.replaceAll(DISPUTE, "").replace(/\n{3,}/g, "\n\n")}</p></details>
            <AskPerson id={id} />
          </>
        ) : <p>{state.stage === "closed" ? "This one is decided. Reply to our last message and tell us what we missed." : "A person has your files already."}</p>}
      </section>
      <p className="note">This is the broker&apos;s side of the demo. <Link href={`/case/${id}`}>Back to the desk</Link></p>
    </div>
  );
}
