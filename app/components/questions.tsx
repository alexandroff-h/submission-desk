"use client";
import { useId, useState } from "react";
import { rulesNeed, targetsOf, toType } from "@/lib/advice";
import type { CaseView } from "@/lib/case";
import { evidenceOf, gapOf, lineOf, readingsOf, type Evidence } from "@/lib/evidence";
import { isClear } from "@/lib/facts";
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
        {issue.file ? null : issue.words ? <Lines view={view} words={issue.words} show={show} /> : issue.kind === "duplicate" ? <Twins view={view} /> : <Pair view={view} issue={issue} show={show} />}
        <p className="why">{issue.detail}</p>
        {mine && (issue.kind === "duplicate" ? <Named view={view} act={act} /> : <Answer view={view} issue={issue} act={act} />)}
      </section>
    );
  });
}

function Pair({ view, issue, show }: { view: CaseView; issue: Issue; show: Show }) {
  const docs = [...view.submission.docs, ...view.state.replies];
  const seen = new Set<string>();
  // A question that names no town, or one that two sites share, stands for several facts. For a gap, only the ones that are missing count.
  const all = targetsOf(issue, view.state);
  const gaps = issue.kind === "missing" ? all.filter((t) => !isClear(view.facts, t.field, t.location)) : all;
  const asked = gaps.length ? gaps : all;
  const read = asked.map((t) => ({ ...t, facts: readingsOf(view.facts, t.field, t.location) }));
  const parts = read
    .flatMap((t) => (t.facts.length ? t.facts.map((x) => evidenceOf(docs, x)) : [gapOf(docs, t.field, t.location)]))
    .filter((e): e is Evidence => e !== null && !seen.has(e.doc + e.quote) && Boolean(seen.add(e.doc + e.quote)));
  // A value that a person typed is one of the sides too.
  const typed = read.flatMap((t) => t.facts.filter((f) => f.by));
  const cards = [...typed.map((f) => <Typed key={`${f.field} ${f.location}`} fact={f} />), ...parts.map((e) => <Piece key={e.doc + e.quote} e={e} show={show} />)];
  // Two sides at most. A gap that no document shows gets an empty card.
  return cards.length ? <div className="pair" data-n={Math.min(cards.length, 2)}>{cards.slice(0, 4)}</div> : <div className="pair gap" data-n={1}><div className="src"><p>None of the {docs.length} documents gives this.</p></div></div>;
}

const Typed = ({ fact }: { fact: CheckedFact }) => (
  <div className="src"><span className="soft small">Typed by {fact.by}</span><dl><div><dt>{fields[fact.field].label}</dt><dd>{fact.value}</dd></div></dl></div>
);

/** The lines with a red-flag word that the documents don't explain. */
function Lines({ view, words, show }: { view: CaseView; words: string[]; show: Show }) {
  const docs = [...view.submission.docs, ...view.state.replies];
  const lines = (view.rules?.unclear ?? []).filter((u) => words.includes(u.rule)).flatMap((u) => u.lines).filter((l, i, all) => all.findIndex((x) => x.doc === l.doc && x.line === l.line) === i);
  return <div className="pair" data-n={Math.min(lines.length, 2)}>{lines.slice(0, 4).map((l) => { const e = lineOf(docs, l); return e ? <Piece key={l.doc + l.line} e={e} show={show} /> : <div className="src" key={l.line}><p>“{l.line}”, typed by a person</p></div>; })}</div>;
}

/** One finding with its source, for facts that decide the file. */
export function Card({ view, fact, title, show, said }: { view: CaseView; fact?: CheckedFact; title: string; show: Show; /** A line of a document, or one that a person typed. */ said?: { doc: string; line: string } }) {
  const docs = [...view.submission.docs, ...view.state.replies];
  const e = said ? lineOf(docs, said) : fact && evidenceOf(docs, fact);
  return (
    <div className="card">
      <h3>{title}</h3>
      {e ? <Piece e={e} show={show} /> : said ? <div className="src"><p>“{said.line}”, typed by a person</p></div> : fact && <div className="src"><p>{fact.value}{fact.by && `, typed by ${fact.by}`}</p></div>}
    </div>
  );
}

function Piece({ e, show }: { e: Evidence; show: Show }) {
  return (
    <div className="src">
      <button className="source" onClick={() => show({ label: e.from, doc: e.doc, quote: e.quote, field: e.field })}>{e.from}</button>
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
  const targets = toType(issue, view.state, view.rules!);
  const several = new Set(targets.map((t) => t.field)).size > 1;
  const label = (t: (typeof targets)[number]) => (targets.length < 2 ? "I know the answer" : `I know ${several ? `the ${fields[t.field].label.toLowerCase()}` : "it"}${t.location ? ` for ${t.location}` : ""}`);
  // Some points have no value to type. A person can close those with a reason, unless the rules need the answer.
  const settle = !rulesNeed(issue, view.state, view.rules!);
  const close = () => { setOpen(null); focusOn(`[id="${id}"] button`, "#panel-matters h1"); };
  if (open === "settle") return <Settle title={issue.title} act={act} onClose={close} />;
  if (open !== null && targets[open]) return <div id={id}><TypeValue {...targets[open]} act={act} onClose={close} /></div>;
  if (!targets.length && !settle) return null;
  return (
    <p className="know" id={id}>
      {targets.map((t, i) => <button key={`${t.field} ${t.location}`} className="link" data-key="a" aria-keyshortcuts="a" onClick={() => setOpen(i)}>{label(t)}</button>)}
      {settle && <button className="link" data-key="a" aria-keyshortcuts="a" onClick={() => setOpen("settle")}>{issue.words ? "They have nothing to do with it" : "This is settled"}</button>}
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
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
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
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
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
      <button className="link" data-key="a" data-press="focus" aria-keyshortcuts="a" aria-disabled={busy} onClick={go}>The insured named {view.submission.broker.firm}{other && " instead"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
