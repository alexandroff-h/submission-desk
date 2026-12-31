import type { Metadata } from "next";
import { RulesForm } from "@/app/components/rules-form";
import { client, people } from "@/config/client";
import { makeGuide } from "@/config/guide";
import { outcomeLabel, stamp } from "@/lib/format";
import { currentPerson } from "@/lib/person";
import { getSettings } from "@/lib/store";
import { workspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Rules" };

export default async function RulesPage() {
  const [person, { settings, log }] = await Promise.all([currentPerson(), workspace().then(getSettings)]);
  const chief = people.find((p) => p.role === "chief")!;
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>Rules</h1><p>What is always a no, who decides what, and what to ask the broker. {person.role === "chief" ? "A change counts once you approve it, on open files too." : `Only ${chief.name}, ${chief.title}, can approve a change.`}</p></div></div>
      <RulesForm key={person.id} saved={settings} chief={chief} editable={person.role === "chief"} />
      <section className="block">
        <h2>Changes</h2>
        {log.length ? <ul className="log">{log.map((c) => <li key={c.at}><div><p className="small">{stamp(c.at)}</p><p>Approved by <b>{c.who}</b></p></div><div>{c.changes.map((x) => <p key={x}>{x}</p>)}<p className="hash">Version {c.version}</p></div></li>)}</ul> : <p>No changes yet. Each one is kept here with a name.</p>}
      </section>
      <section className="block">
        <details>
          <summary>The rules as the agents read them</summary>
          <p className="note" style={{ margin: "0.4rem 0" }}>Lines marked “{client.short}” come from Dana Whitfield. The rest are our assumptions until {client.short} confirms them.</p>
          <ul className="guide-list">{makeGuide(settings).map((g) => <li key={g.id}><b>{g.id}</b><span>{g.text} <span className="soft small">{outcomeLabel[g.outcome]}, {g.from === "Dana" ? client.short : "assumed"}</span></span></li>)}</ul>
        </details>
      </section>
    </div>
  );
}
