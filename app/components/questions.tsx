"use client";
import { useId, useState } from "react";
import { rulesNeed, targetsOf } from "@/lib/advice";
import type { CaseView } from "@/lib/case";
import { evidenceOf, gapOf, readingsOf, type Evidence } from "@/lib/evidence";
import { fields, type CheckedFact, type Field, type Issue } from "@/lib/types";
import { focusOn } from "./focus";
import type { Show } from "./matters";
import type { Act } from "./send";

/** Each open question with the words that caused it, side by side. */
export function Questions({ view, mine, show, act, setHot }: { view: CaseView; mine: boolean; show: Show; act: Act; setHot: (title: string | null) => void }) {
  return view.open.map((issue) => {
    return (
      <section key={issue.title} className="q" onMouseEnter={() => setHot(issue.title)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(issue.title)} onBlur={() => setHot(null)}>
        <h2>{issue.title}</h2>
        {issue.kind === "duplicate" ? <Twins view={view} /> : <Pair view={view} issue={issue} show={show} />}
        <p className="why">{issue.detail}</p>
        {mine && (issue.kind === "duplicate" ? <Named view={view} act={act} /> : <Answer view={view} issue={issue} act={act} />)}
      </section>
    );
  });
}

function Pair({ view, issue, show }: { view: CaseView; issue: Issue; show: Show }) {
  const docs = [...view.submission.docs, ...view.state.replies];
  const seen = new Set<string>();
  const parts = issue.fields
    .flatMap((f) => {
      const read = readingsOf(view.facts, f, issue.location).map((x) => evidenceOf(docs, x));
      return read.length ? read : [gapOf(docs, f, issue.location)];
    })
    .filter((e): e is Evidence => e !== null && !seen.has(e.doc + e.quote) && Boolean(seen.add(e.doc + e.quote)));
  // Two sides at most. A gap that no document shows gets an empty card.
  return parts.length ? <div className="pair" data-n={Math.min(parts.length, 2)}>{parts.slice(0, 4).map((e, i) => <Piece key={i} e={e} show={show} />)}</div> : <div className="pair gap" data-n={1}><div className="src"><p>None of the {docs.length} documents gives this.</p></div></div>;
}

/** One finding with its source, for facts that decide the file. */
export function Card({ view, fact, title, show }: { view: CaseView; fact?: CheckedFact; title: string; show: Show }) {
  const e = fact && evidenceOf([...view.submission.docs, ...view.state.replies], fact);
  return (
    <div className="card">
      <h3>{title}</h3>
      {e ? <Piece e={e} show={show} /> : fact && <div className="src"><p>{fact.value}{fact.by && `, typed by ${fact.by}`}</p></div>}
    </div>
  );
}

function Piece({ e, show }: { e: Evidence; show: Show }) {
  return (
    <div className="src">
      <button className="source" onClick={() => show({ doc: e.doc, quote: e.quote, field: e.field, key: e.doc + e.quote })}>{e.from}</button>
      {e.lines ? <dl>{e.lines.map((l, i) => <div key={i} className={l.sum ? "sum" : undefined}><dt>{l.label}</dt><dd>{l.hit ? <mark>{l.value}</mark> : l.value}</dd></div>)}</dl> : <p>“{e.text![0]}<mark>{e.text![1]}</mark>{e.text![2]}”</p>}
    </div>
  );
}

function Twins({ view }: { view: CaseView }) {
  const total = view.facts.filter((f) => f.field === "total_value").at(-1)?.value ?? "Missing";
  return (
    <div className="pair" data-n={2}>
      <div className="src"><span className="soft small">This one</span><dl><div><dt>Broker</dt><dd><mark>{view.submission.broker.firm}</mark></dd></div><div><dt>Total insured value</dt><dd>{total}</dd></div></dl></div>
      {view.twins.filter((t) => !t.settled).map((t) => <div className="src" key={t.id}><a className="source" href={`/case/${t.id}`}>The other one</a><dl><div><dt>Broker</dt><dd><mark>{t.firm}</mark></dd></div><div><dt>Total insured value</dt><dd>{t.total}</dd></div></dl></div>)}
    </div>
  );
}

/** For an answer that came by phone, or that the person knows. */
function Answer({ view, issue, act }: { view: CaseView; issue: Issue; act: Act }) {
  const [open, setOpen] = useState<number | "settle" | null>(null);
  const id = useId();
  // A claims history has to be a document, so only building details and values can be typed here.
  const field = issue.fields.find((f) => f !== "claims_count" && f !== "claims_issued" && f !== "operations");
  const typed = (t: { field: Field; location: string | null }) => view.facts.some((f) => f.by && f.field === t.field && (f.location ?? "").toLowerCase() === (t.location ?? "").toLowerCase());
  const targets = targetsOf(issue, view.state).filter((t) => t.field === field && !typed(t));
  // A vague statement has no value to type. A person can close it with a reason, unless the rules need the answer.
  const settle = !targets.length && !rulesNeed(issue, view.state, view.rules!);
  const close = () => { setOpen(null); focusOn(`[id="${id}"] button`, "#panel-matters h1"); };
  if (open === "settle") return <Settle title={issue.title} act={act} onClose={close} />;
  if (open !== null && targets[open]) return <div id={id}><TypeValue {...targets[open]} act={act} onClose={close} /></div>;
  if (!targets.length && !settle) return null;
  return (
    <p className="know" id={id}>
      {targets.map((t, i) => <button key={t.location} className="link" onClick={() => setOpen(i)}>{targets.length > 1 ? `I know it for ${t.location}` : "I know the answer"}</button>)}
      {settle && <button className="link" onClick={() => setOpen("settle")}>This is settled</button>}
    </p>
  );
}

function Settle({ title, act, onClose }: { title: string; act: Act; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  return (
    <form
      className="type"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const said = await act("act", { type: "settle", title, reason: String(new FormData(e.currentTarget).get("reason") ?? "") });
        setBusy(false);
        setError(said);
        if (!said) onClose();
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <label htmlFor={id}>How do you know?</label>
      <input id={id} name="reason" autoFocus autoComplete="off" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />
      <button className="btn main" aria-disabled={busy}>Save</button>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      {error && <p className="error" role="alert" id={`${id}-error`}>{error}</p>}
    </form>
  );
}

export function TypeValue({ field, location, value, act, onClose }: { field: Field; location: string | null; value?: string; act: Act; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  return (
    <form
      className="type"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const said = await act("act", { type: "correct", field, location, value: String(new FormData(e.currentTarget).get("value") ?? "") });
        setBusy(false);
        setError(said);
        if (!said) onClose();
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <label htmlFor={id}>{fields[field].label}{location && `, ${location}`}</label>
      {field === "sprinklers" ? <select id={id} name="value" autoFocus defaultValue={value ?? ""}><option value="" disabled>Choose</option><option>Yes</option><option>No</option></select> : <input id={id} name="value" autoFocus defaultValue={value} autoComplete="off" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />}
      <button className="btn main" aria-disabled={busy}>Save</button>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      {error && <p className="error" role="alert" id={`${id}-error`}>{error}</p>}
    </form>
  );
}

function Named({ view, act }: { view: CaseView; act: Act }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const other = view.twins.find((t) => t.named);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const said = await act("act", { type: "named" });
    setBusy(false);
    setError(said);
    if (!said) focusOn("#panel-matters h1");
  };
  return (
    <>
      {other && <p className="why">{other.named!.by} marked {other.firm} as the broker the insured named, so this one can&apos;t be quoted.</p>}
      <button className="link" aria-disabled={busy} onClick={go}>The insured named {view.submission.broker.firm}{other && " instead"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
