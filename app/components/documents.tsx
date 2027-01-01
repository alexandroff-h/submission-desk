"use client";
import { useEffect, useRef, useState } from "react";
import { docName } from "@/lib/evidence";
import { tableOf } from "@/lib/schedule";
import type { Doc, Field } from "@/lib/types";

/** The words to highlight, and which fact asked for them. */
export type Mark = { doc: string; quote: string; field: Field; key: string };

const flat = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function Documents({ docs, mark }: { docs: Doc[]; mark: Mark | null }) {
  const [open, setOpen] = useState(docs[0].id);
  const [seen, setSeen] = useState(mark);
  if (mark !== seen) {
    setSeen(mark);
    if (mark?.doc && docs.some((d) => d.id === mark.doc)) setOpen(mark.doc);
  }
  const [count, setCount] = useState(docs.length);
  if (docs.length !== count) {
    setCount(docs.length);
    if (docs.length > count) setOpen(docs[count].id);
  }
  const doc = docs.find((d) => d.id === open) ?? docs[0];
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mark) return;
    paper.current?.querySelector(".marked, .marked-cell")?.scrollIntoView({ block: "center" });
  }, [mark]);

  const move = (e: React.KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    const next = docs[(docs.indexOf(doc) + by + docs.length) % docs.length];
    setOpen(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };
  return (
    <>
      <div className="pills" role="tablist" aria-label="Documents" onKeyDown={move}>
        {docs.map((d) => (
          <button key={d.id} id={`tab-${d.id}`} role="tab" aria-selected={d === doc} aria-controls="paper" tabIndex={d === doc ? 0 : -1} onClick={() => setOpen(d.id)}>
            {docName(d)}
          </button>
        ))}
      </div>
      <div className="paper" id="paper" role="tabpanel" aria-labelledby={`tab-${doc.id}`} ref={paper}>
        {doc.fileName !== "Email" && (
          <p className="name"><span>{doc.fileName}</span>{doc.url && <a href={doc.url} target="_blank" rel="noreferrer">Open the original file</a>}</p>
        )}
        {doc.scanned && <p className="warn">This is a scan. The AI typed it out, so compare a figure with the original in the broker&apos;s email before you rely on it.</p>}
        {doc.pending ? <p role="status">The AI is typing out this scan.</p> : doc.unread ? <p>{doc.unread}</p> : <Body doc={doc} quote={mark?.doc === doc.id ? mark.quote : ""} markKey={mark?.key ?? ""} field={mark?.field} />}
      </div>
    </>
  );
}

function Body({ doc, quote, markKey, field }: { doc: Doc; quote: string; markKey: string; field?: Field }) {
  const lines = doc.text.split("\n");
  const cells = lines.map((l) => l.split(" | "));
  const hit = (line: string) => quote !== "" && flat(line).includes(flat(quote));

  if (cells.length > 1 && cells.every((c) => c.length > 2)) {
    const [head, ...rows] = cells;
    // The row proves the value. The cell with the value itself is marked stronger.
    const exact = field && tableOf(doc)?.where.get(field === "total_value" ? "location_value" : field);
    const look = (on: boolean, col: number) => (!on ? undefined : exact === undefined || exact === col ? "marked-cell" : "near");
    // A wide schedule turns on its side, one column per location, so no fact is cut off.
    if (head.length > 5 && rows.length <= 5)
      return (
        <div className="scroll" tabIndex={0} role="region" aria-label="Table">
          <table>
            <tbody>
              {head.map((h, j) => (
                <tr key={h}>
                  <th scope="row">{h}</th>
                  {rows.map((r, i) => { const on = hit(lines[i + 1]); return j === 0 ? <th key={on ? markKey + i : i} scope="col" className={look(on, j)}>{r[j]}</th> : <td key={on ? markKey + i : i} className={look(on, j)}>{r[j] || (on && j === exact ? "Empty" : "")}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    return (
      <div className="scroll" tabIndex={0} role="region" aria-label="Table, scrolls sideways">
        <table>
          <thead><tr>{head.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => { const on = hit(lines[i + 1]); return <tr key={on ? markKey + i : i} >{r.map((c, j) => <td key={j} className={look(on, j)}>{c || (on && j === exact ? "Empty" : "")}</td>)}</tr>; })}</tbody>
        </table>
      </div>
    );
  }
  return lines.map((line, i) => {
    const on = hit(line);
    const at = on ? line.toLowerCase().indexOf(quote.trim().toLowerCase()) : -1;
    if (cells[i].length > 1) return <div key={on ? markKey + i : i} className={`row${cells[i].length > 2 ? " three" : ""}${on ? " marked" : ""}`}>{cells[i].map((c, j) => <span key={j}>{c}</span>)}</div>;
    if (on && at >= 0) return <p key={markKey + i} className="line">{line.slice(0, at)}<mark className="marked">{line.slice(at, at + quote.trim().length)}</mark>{line.slice(at + quote.trim().length)}</p>;
    return <p key={i} className={`line${on ? " marked" : ""}`}>{line}</p>;
  });
}
