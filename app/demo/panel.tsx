"use client";
import { useRef } from "react";
import type { DemoData } from "@/lib/demo";
import { Broker } from "./broker";
import { NewEmail } from "./new-email";
import { ReadAll, type Reading } from "./read-all";
import { SignedInAs } from "./signed-in-as";
import { StartOver } from "./start-over";

/** Everything that only a demo needs: who is signed in, the brokers' side of the mail, and a clean start. */
export function Panel({ data, path, hide, away }: { data: DemoData; path: string; hide: () => void; /** Gets a drawer out of the way of the product. */ away: () => void }) {
  const [, id, record] = path.match(/^\/case\/([^/]+)(\/record)?$/) ?? [];
  const file = data.files.find((f) => f.id === id);
  const reading = useRef<Reading>(null);
  return (
    <>
      <section className="demo-head">
        <div><h2>Demo controls</h2><p className="demo-soft">Not part of the product</p></div>
        <button className="demo-btn demo-hide" onClick={hide}>Hide</button>
      </section>
      <SignedInAs {...{ data, path, file, away }} />
      {file && <Broker key={file.id} file={file} live={data.live} firstReply={data.firstReply} onCase={!record} />}
      <NewEmail live={data.live} path={path} onFile={Boolean(file)} />
      <ReadAll ref={reading} ids={data.unread.map((f) => f.id)} />
      <section>
        <details>
          <summary><h2>What is real</h2></summary>
          <p>Real: the agents, the rule check, who gets what, the record.</p>
          <p>Made up: the emails and files, the people, the policy system.</p>
          <p>{data.live ? "The agents are live." : "The agents give saved answers, because there is no API key."}</p>
        </details>
      </section>
      <StartOver away={away} stop={async () => reading.current?.stop()} />
    </>
  );
}
