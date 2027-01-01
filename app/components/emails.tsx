import type { CaseView } from "@/lib/case";
import { docName } from "@/lib/evidence";
import { stamp } from "@/lib/format";
import { firstName } from "@/lib/headline";
import { threadOf } from "@/lib/thread";
import { Letter } from "./letter";
import type { Show } from "./matters";

/** Every email with the broker. The newest two are open, and the older ones show their first line. */
export function Emails({ view, show }: { view: CaseView; show: Show }) {
  const all = threadOf(view);
  return (
    <div className="thread">
      {all.map((m, i) => (
        <details key={m.at + m.from + i} className="mail" open={i >= all.length - 2} data-from={m.from}>
          <summary className="head"><b>{m.who}</b><span>{m.from === "broker" ? "To Underwriting" : `To ${view.submission.broker.name}`}, {stamp(m.at)}</span><span className="peek">{m.body.replace(/\s+/g, " ")}</span></summary>
          {m.subject && <p className="subject">{m.subject}</p>}
          <Letter body={m.body || "No message, only files."} id={view.submission.id} />
          {m.docs.length > 0 && <p className="files">{m.docs.map((d) => <button key={d.id} className="source" onClick={() => show({ label: docName(d), doc: d.id })}>{d.fileName}</button>)}</p>}
        </details>
      ))}
      {view.state.stage === "broker" && <p className="note">{firstName(view.submission.broker.name)} hasn&apos;t answered yet.</p>}
    </div>
  );
}

/** Beside the next step: the newest answer from the broker above it, or else just the way to the emails below it. */
export function Mailbox({ view, open, top }: { view: CaseView; open: () => void; top?: boolean }) {
  const all = threadOf(view);
  const last = all.slice(1).findLast((m) => m.from === "broker");
  const way = <button type="button" className="link" onClick={open}>{all.length === 1 ? "Read the email" : all.length === 2 ? "Read both emails" : `Read all ${all.length} emails`}</button>;
  // The broker's own words can be on the screen already, as the reason the file is here.
  const shown = last && [view.state.handover?.reason, view.state.dispute?.text].includes(last.body);
  const answered = last && !shown && !view.state.final;
  if (Boolean(answered) !== Boolean(top)) return null;
  return answered ? <div className="handover answer"><b>{last.who} answered</b><p>{last.body || "No message, only files."}</p>{way}</div> : <p className="mailbox">{way}</p>;
}
