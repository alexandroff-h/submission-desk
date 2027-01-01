"use client";
import { useEffect, useRef, useState } from "react";
import type { CaseView } from "@/lib/case";
import { docName, readingsOf } from "@/lib/evidence";
import { locationsOf } from "@/lib/facts";
import { fields, locationFields, submissionFields, type Field } from "@/lib/types";
import { focusOn } from "./focus";
import type { Mark } from "./documents";
import { SourceButton, type Show } from "./matters";
import { TypeValue } from "./questions";
import type { Act } from "./send";

export const factCount = (v: CaseView) => new Set(v.facts.map((f) => `${f.location}/${f.field}`)).size;

/** Everything that goes to the policy system. The person who holds the file can correct any of it. */
export function Facts({ view, show, act, mark }: { view: CaseView; show: Show; act: Act; mark: Mark | null }) {
  const at = mark?.fact && mark.fact !== "all" ? mark.fact : null;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (at) box.current?.querySelector("[data-lit]")?.scrollIntoView({ block: "center" }); }, [at]);
  const group = (title: string, names: Field[], location: string | null) => (
    <section className="facts" key={title}>
      <h2>{title}</h2>
      <dl>{names.map((f) => <Row key={f} {...{ field: f, location, view, show, act }} lit={at?.field === f && (at.location ?? "") === (location ?? "")} />)}</dl>
    </section>
  );
  return (
    <div ref={box}>
      {group("The business", submissionFields, null)}
      {locationsOf(view.facts).map((l) => group(l, locationFields, l))}
    </div>
  );
}

function Row({ field, location, view, show, act, lit }: { field: Field; location: string | null; view: CaseView; show: Show; act: Act; lit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const list = readingsOf(view.facts, field, location);
  const typed = list.find((f) => f.by);
  const before = readingsOf(view.replaced, field, location).filter((f) => !list.some((x) => x.normalized.toLowerCase() === f.normalized.toLowerCase()));
  const docs = [...view.submission.docs, ...view.state.replies];
  const id = `change-${field}-${(location ?? "all").replace(/\W+/g, "-")}`;
  const asked = view.open.some((i) => i.fields.includes(field) && (i.location ?? "").toLowerCase() === (location ?? "").toLowerCase());
  return (
    <div data-asked={asked || undefined} data-lit={lit || undefined}>
      <dt>{fields[field].label}</dt>
      <dd>
        {list.length ? list.map((f, i) => <p key={i}><span>{f.value}{!f.found && <small>The document doesn't show this value</small>}</span><SourceButton view={view} fact={f} show={show} /></p>) : <p><span className={fields[field].required ? "missing" : "soft"}>{fields[field].required ? "Missing" : "Not given"}</span></p>}
        {before.length > 0 && <p className="was">Before: {before.map((f) => { const d = docs.find((x) => x.id === f.doc); return f.value + (d ? ` (${docName(d)})` : ""); }).join(", ")}</p>}
        {editing && <TypeValue field={field} location={location} value={list.length === 1 ? list[0].value : undefined} act={act} onClose={() => { setEditing(false); focusOn(`#${id}`); }} />}
        {error && <p className="error" role="alert">{error}</p>}
      </dd>
      {view.mine && !editing && (
        <dd className="edit">
          {typed && <button className="link" onClick={async () => { setError(await act("act", { type: "undo", field, location })); focusOn(`#${id}`); }}>Undo<span className="sr"> the typed {fields[field].label.toLowerCase()}</span></button>}
          <button className="link" id={id} onClick={() => setEditing(true)}>{list.length ? "Change" : "Type it"}<span className="sr"> {fields[field].label.toLowerCase()}{location && ` for ${location}`}</span></button>
        </dd>
      )}
    </div>
  );
}
