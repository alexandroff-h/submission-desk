import Link from "next/link";
import { client } from "@/config/client";
import { currentPerson } from "@/lib/person";
import { queueOf, waitingFor, type Group } from "@/lib/queue";
import { getSettings, loadAll } from "@/lib/store";
import { workspace } from "@/lib/workspace";
import { ConfirmAll } from "./components/confirm-all";
import { PrepareAll, PrepareProgress, RowStatus } from "./components/prepare";
import { ResetButton } from "./components/reset-button";

export default async function Inbox() {
  const ws = await workspace();
  const [all, person, { settings }] = await Promise.all([loadAll(ws), currentPerson(), getSettings(ws)]);
  const groups = queueOf(all, person, settings);
  const waiting = waitingFor(groups).length;
  const fresh = groups.find((g) => g.key === "new")?.rows ?? [];
  const title = !waiting ? "Nothing waits for you" : fresh.length === waiting ? `${waiting} new ${waiting === 1 ? "submission" : "submissions"}` : `${waiting} ${waiting === 1 ? "file needs" : "files need"} you`;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p>A first answer to the broker takes {client.todayFirstResponse} today.</p>
        </div>
        <PrepareProgress />
        <div className="actions">
          {fresh.length > 0 && <PrepareAll ids={fresh.map((r) => r.id)} />}
          {person.role === "assistant" && <Link className="btn" href="/new">Send a test email</Link>}
        </div>
      </div>
      {groups.map((g) => <Files key={g.key} group={g} />)}
      <ResetButton />
    </div>
  );
}

function Files({ group: g }: { group: Group }) {
  const list = (
    <ul>
      {g.rows.map((r) => (
        <li className="entry" key={r.id}>
          <div><Link href={`/case/${r.id}`}>{r.name}</Link><p>{r.from}</p></div>
          <RowStatus id={r.id}><span className="why">{r.why}</span></RowStatus>
          <p className="num">{r.value}</p>
          <p className="num">{r.look || r.when}{r.sure && <small>{r.sure}</small>}</p>
        </li>
      ))}
    </ul>
  );
  // Files that are with someone else stay folded, so a person sees their own first.
  if (g.key === "others") return <section className="group"><details><summary>{g.title} <span>{g.rows.length}</span></summary>{list}</details></section>;
  return (
    <section className="group">
      <div className="group-head">
        <h2>{g.title} <span>{g.rows.length}</span></h2>
        {g.key === "flagged" && <ConfirmAll ids={g.rows.map((r) => r.id)} />}
      </div>
      {list}
    </section>
  );
}
