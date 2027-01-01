"use client";
import { useEffect, useRef, useState } from "react";
import { docName } from "@/lib/evidence";
import type { Spot } from "@/lib/proof";
import { tableOf } from "@/lib/schedule";
import type { Doc, Field } from "@/lib/types";
import { Key } from "./key";

/** The place that proves something, and which button asked for it. */
export type Mark = Omit<Spot, "label"> & { key: string };

const flat = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** What a browser can show by itself. Anything else is a download. */
const shows = (d: Doc) => (!d.url ? null : /\.pdf$/i.test(d.fileName) ? "pdf" : /\.(png|jpe?g)$/i.test(d.fileName) ? "image" : null);
/** The page of the original that the words are on. */
const pageOf = (d: Doc, quote: string) => {
  const line = quote ? d.text.split("\n").findIndex((l) => flat(l).includes(flat(quote))) : -1;
  return line < 0 || !d.pages ? 1 : Math.max(1, d.pages.filter((start) => start <= line).length);
};

export function Documents({ docs, mark }: { docs: Doc[]; mark: Mark | null }) {
  const [open, setOpen] = useState(docs[0].id);
  /** The file as the broker sent it, in place of its text. */
  const [original, setOriginal] = useState(false);
  const [seen, setSeen] = useState(mark);
  if (mark !== seen) {
    setSeen(mark);
    if (mark?.doc && docs.some((d) => d.id === mark.doc)) { setOpen(mark.doc); setOriginal(false); }
  }
  const [count, setCount] = useState(docs.length);
  if (docs.length !== count) {
    setCount(docs.length);
    if (docs.length > count) setOpen(docs[count].id);
  }
  const doc = docs.find((d) => d.id === open) ?? docs[0];
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mark || original) return;
    paper.current?.querySelector(".marked, .marked-cell")?.scrollIntoView({ block: "center" });
  }, [mark, original]);

  const move = (e: React.KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    const next = docs[(docs.indexOf(doc) + by + docs.length) % docs.length];
    setOpen(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };
  const quote = mark?.doc === doc.id ? (mark.quote ?? "") : "";
  const kind = shows(doc);
  const page = kind === "pdf" ? pageOf(doc, quote) : 1;
  const inText = !quote || flat(doc.text).includes(flat(quote)) || doc.text.split("\n").some((l) => flat(l).includes(flat(quote)));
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
          <div className="name">
            <span>{doc.fileName}</span>
            {kind && <button className="btn small-btn" aria-keyshortcuts="o" data-key="o" onClick={() => setOriginal(!original)}>{original ? "Show the text" : "Show the original"}<Key k="o" /></button>}
            {doc.url && <a href={page > 1 ? `${doc.url}#page=${page}` : doc.url} target="_blank" rel="noreferrer" download={kind ? undefined : doc.fileName}>{kind ? "Open in a new tab" : "Download the original"}</a>}
          </div>
        )}
        {doc.scanned && !original && <p className="warn">This is a scan. The AI typed it out, so compare a figure with the original before you rely on it.</p>}
        {doc.fileName !== "Email" && !doc.url && !doc.pending && <p className="warn">The demo had no room to keep this original, so only its text is here.</p>}
        {!inText && !original && !doc.pending && !doc.unread && <p className="warn">The agent gave these words, but they aren&apos;t in this document: “{quote}”.{doc.url && " Compare with the original."}</p>}
        {original && kind ? (
          <>
            {quote && inText && <p className="look">Look for <mark>{quote.replace(/( \| )+/g, " ")}</mark>{page > 1 && ` on page ${page}`}</p>}
            {kind === "pdf" ? <iframe key={`${doc.id} ${page}`} className="original" src={`${doc.url}#page=${page}&navpanes=0&view=FitH`} title={`${doc.fileName}, the original`} /> : <img className="original" src={doc.url} alt={`${doc.fileName}, the original`} />}
          </>
        ) : doc.pending ? <p role="status">The AI is typing out this scan.</p> : doc.unread ? <p>{doc.unread}</p> : <Body doc={doc} quote={quote} markKey={mark?.key ?? ""} field={mark?.field} />}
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
