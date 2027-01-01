import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/app/components/print-button";
import { docsOf } from "@/lib/agents";
import { loadCase, viewOf } from "@/lib/case";
import { between, outcomeLabel, stamp } from "@/lib/format";
import { identity } from "@/lib/policy-system";
import { describe, factRows } from "@/lib/record-text";
import { getEvents, recordIntact } from "@/lib/store";
import { docLabel } from "@/lib/types";
import { docNote } from "@/lib/unread";
import { workspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Record" };

export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  const ws = await workspace();
  const { all, self, settings, team } = await loadCase(ws, (await params).id);
  if (!self) notFound();
  const { submission: sub, state } = self;
  // A decided file keeps the suggestion as it was at that moment.
  const view = viewOf(self, all, team[0], settings, team);
  const said = state.final?.suggested ?? (state.triage && view.suggested && view.confidence ? { outcome: state.triage.recommendation, now: view.suggested === state.triage.recommendation ? undefined : view.suggested, sure: view.confidence.score } : null);
  const events = await getEvents(ws, sub);
  const intact = recordIntact(events);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{identity(self).name || sub.subject}</h1>
          <p>
            {state.final ? `${state.final.decision === "quote" ? "Quoted" : "Declined"} by ${state.final.by}, ${between(sub.received, state.final.at)} after it arrived.` : "Not decided yet."}{" "}
            {intact ? "No entry was changed since it was written." : "Warning: an entry was changed after it was written."}
          </p>
        </div>
        <div className="actions">
          <Link className="btn" href={`/case/${sub.id}`}>Open the submission</Link>
          <PrintButton />
          <a className="btn" href={`/api/cases/${sub.id}/record`} download>Download</a>
        </div>
      </div>
      <section className="block">
        <h2>In short</h2>
        <dl className="sum">
          <div><dt>Information used</dt><dd>{docsOf(self).map((d) => (d.kind === "other" ? d.fileName : docLabel[d.kind]) + (docNote(d) && ` (${docNote(d)})`)).join(", ")}{state.corrections.length > 0 && `. ${state.corrections.length} ${state.corrections.length === 1 ? "value" : "values"} corrected by a person`}</dd></div>
          <div><dt>What the agents suggested</dt><dd>{state.triage ? `${outcomeLabel[said?.outcome ?? state.triage.recommendation]}${said && !said.now ? `, ${said.sure}% sure` : ""}. ${state.triage.summary}${said?.now ? ` After a person's changes: ${outcomeLabel[said.now].toLowerCase()}, ${said.sure}% sure.` : ""}` : "Not prepared yet"}</dd></div>
          <div><dt>Who decided</dt><dd>{state.final ? `${state.final.by}, ${stamp(state.final.at)}` : "Nobody yet"}</dd></div>
          <div><dt>Decision and why</dt><dd>{state.final ? `${state.final.decision === "quote" ? "Quote" : "Decline"}. ${state.final.reason}${state.final.filledIn ? " The rule filled in this reason, and the person confirmed it." : ""}` : "Not decided yet"}</dd></div>
        </dl>
      </section>
      <section className="block">
        <h2>What happened</h2>
        <ol className="log">
          {events.map((e) => (
            <li key={e.seq}>
              <div><p className="small">{stamp(e.at)}</p><p><b>{e.who}</b></p><p className="note">{e.role}</p></div>
              <div>
                <p><b>{e.what}</b></p>
                <dl>{describe(e).map(([k, v], i) => <div key={i}>{k && <dt className="small">{k}</dt>}<dd>{v}</dd></div>)}</dl>
                {factRows(e).length > 0 && (
                  <details>
                    <summary>{factRows(e).length} facts</summary>
                    <div className="scroll"><table className="facts-table"><tbody>{factRows(e).map((f) => <tr key={f.fact + f.value}><td>{f.fact}</td><td><b>{f.value}</b></td><td className="soft">{f.from.join(", ")}</td></tr>)}</tbody></table></div>
                  </details>
                )}
                <p className="hash">Entry {e.seq}, seal {e.hash.slice(0, 16)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="block">
        <h2>Documents used</h2>
        {docsOf(self).map((d) => (
          <details key={d.id}>
            <summary>{docLabel[d.kind]}, {d.fileName}{docNote(d) && `, ${docNote(d)}`}</summary>
            {d.url && <p><a href={d.url} target="_blank" rel="noreferrer">Open the original file</a></p>}
            <p className="sent">{d.text || d.unread}</p>
            <p className="hash">File fingerprint (SHA-256) {d.sha256}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
