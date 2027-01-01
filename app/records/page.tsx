import type { Metadata } from "next";
import Link from "next/link";
import { stageLabel, stamp } from "@/lib/format";
import { identity } from "@/lib/policy-system";
import { desk } from "@/lib/desk";
import { getEvents, recordIntact } from "@/lib/store";
import { holderOf } from "@/lib/team";
import { RandomButton } from "../components/random-button";

export const metadata: Metadata = { title: "Records" };

export default async function Records() {
  const { ws, all, team } = await desk();
  const rows = (await Promise.all(all.map(async (h) => ({ h, events: await getEvents(ws, h.submission) })))).sort((a, b) => b.events.at(-1)!.at.localeCompare(a.events.at(-1)!.at));
  return (
    <div className="page">
      <div className="page-head"><div><h1>Records</h1><p>Every submission has one, from the first mail to the decision. Newest change first.</p></div><div className="actions"><RandomButton ids={(rows.some((r) => r.h.state.final) ? rows.filter((r) => r.h.state.final) : rows).map((r) => r.h.submission.id)} /></div></div>
      <section className="group" aria-label="All submissions">
        <ul>
          {rows.map(({ h, events }) => {
            const last = events.at(-1)!;
            return (
              <li className="entry" key={h.submission.id}>
                <div><Link href={`/case/${h.submission.id}/record`}>{identity(h).name || h.submission.subject}</Link><p className="note">{h.submission.broker.firm}</p></div>
                <p>{last.what}<small>{last.who}, {stamp(last.at)}</small></p>
                <p className="num">{h.state.final ? (h.state.final.decision === "quote" ? "Quoted" : "Declined") : holderOf(h.state, team) ? `With ${holderOf(h.state, team)!.name}` : stageLabel[h.state.stage]}</p>
                <p className="num">{events.length} {events.length === 1 ? "entry" : "entries"}{!recordIntact(events) && ", changed"}</p>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
