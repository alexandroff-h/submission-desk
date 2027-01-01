"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CaseView } from "@/lib/case";
import { threadOf } from "@/lib/thread";
import { stepNames, type StepName } from "@/lib/types";
import { Documents, type Mark } from "./documents";
import type { Spot } from "@/lib/proof";
import { Emails } from "./emails";
import { Facts, factCount } from "./facts";
import { focusOn, switched } from "./focus";
import { Matters } from "./matters";
import { NextStep, stepTitle } from "./next-step";
import { send } from "./send";

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;
type Tab = "matters" | "docs" | "facts" | "emails";

/** One submission: the list of files, what matters about this one, and the next step. */
export function CaseScreen({ first, name, queue, next }: { first: CaseView; name: string; queue: React.ReactNode; next: { id: string; name: string } | null }) {
  const router = useRouter();
  const [view, setView] = useState(first);
  const [step, setStep] = useState<StepName | null>(null);
  const [runError, setRunError] = useState("");
  const { submission: sub, state } = view;
  const docs = [...sub.docs, ...state.replies];
  const id = sub.id;

  const run = useCallback(
    async (steps: StepName[], again = false) => {
      setRunError("");
      for (const s of steps) {
        setStep(s);
        const r = await send<CaseView>(`/api/cases/${id}/run`, { step: s, again });
        if (r.error !== undefined) {
          setRunError(r.error);
          break;
        }
        setView(r.data);
      }
      setStep(null);
      router.refresh();
    },
    [id, router],
  );

  // The agents start by themselves on a file that isn't prepared.
  const started = useRef("");
  const missing = stepNames.filter((s) => !state[s]);
  const round = `${state.replies.length}`;
  const due = (state.stage === "arrived" || state.stage === "assistant") && missing.length > 0;
  useEffect(() => {
    if (!due || started.current === round) return;
    started.current = round;
    void run(missing);
  }, [due, round, run]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (url: "act" | "reply", body: unknown) => {
    const r = await send<CaseView>(`/api/cases/${id}/${url}`, body);
    if (r.error !== undefined) return r.error;
    setView(r.data);
    trail.current = [];
    setMark(null);
    router.refresh();
    return "";
  };

  // Another person gets a new screen, so the keyboard starts at its top.
  useEffect(() => { if (switched.now) { switched.now = false; focusOn("#main h1", "#next h2"); } }, []);

  /* ---------- the three views of the file ---------- */
  const [tab, setTab] = useState<Tab>("matters");
  const [mark, setMark] = useState<Mark | null>(null);
  const column = useRef<HTMLElement>(null);
  /** Where the reader was before each proof, because one proof can lead to the next. */
  type Place = { tab: Tab; column: number; page: number; from: HTMLElement | null; mark: Mark | null };
  const trail = useRef<Place[]>([]);
  const returning = useRef<Place | null>(null);

  /** Opens a document at the quoted words, or the fact itself, and remembers where the reader was. */
  const show = (m: Spot) => {
    trail.current = [...(mark ? trail.current : []), { tab, column: column.current?.scrollTop ?? 0, page: window.scrollY, from: document.activeElement as HTMLElement | null, mark }];
    setMark({ ...m, key: JSON.stringify(m) });
    setTab(m.fact ? "facts" : "docs");
  };
  const back = () => {
    const to = trail.current.at(-1);
    trail.current = trail.current.slice(0, -1);
    returning.current = to ?? null;
    setTab(to?.tab ?? "matters");
    setMark(to?.mark ?? null);
  };
  const pick = (t: Tab) => {
    trail.current = [];
    setMark(null);
    setTab(t);
  };
  const way = useRef<HTMLButtonElement>(null);
  const shown = useRef(tab);
  useBeforePaint(() => {
    const moved = shown.current !== tab;
    shown.current = tab;
    // A view opens at its top. On a phone only when the page is already scrolled past it.
    if (moved && !returning.current && !mark && column.current) {
      column.current.scrollTo(0, 0);
      const top = column.current.getBoundingClientRect().top + window.scrollY;
      if (window.scrollY > top) window.scrollTo(0, top);
    }
    if (returning.current) settle(returning.current);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const settle = (at: Place) => {
    column.current?.scrollTo(0, at.column);
    window.scrollTo(0, at.page);
    at.from?.focus({ preventScroll: true });
  };
  useEffect(() => {
    // Coming back wins over the proof that is still open there and would scroll to its own line.
    if (returning.current) settle(returning.current);
    else if (mark) way.current?.focus({ preventScroll: true });
    returning.current = null;
  }, [mark]);
  // Esc leads back from a proof to the reason that it belongs to.
  useEffect(() => {
    if (!mark) return;
    const leave = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !(e.target as HTMLElement).closest?.("input, textarea, select, dialog")) back(); };
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [mark]); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs: [Tab, string, number | null][] = [["matters", "What matters", null], ["docs", "Documents", docs.length], ["facts", "All facts", state.reader ? factCount(view) : null], ["emails", "Emails", threadOf(view).length]];
  const emails = () => { pick("emails"); focusOn("#view-emails"); };
  const move = (e: React.KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    const to = tabs[(tabs.findIndex(([t]) => t === tab) + by + tabs.length) % tabs.length][0];
    pick(to);
    document.getElementById(`view-${to}`)?.focus();
  };

  /** The question under the pointer or the keyboard. Its paragraph in the message lights up. */
  const [hot, setHot] = useState<string | null>(null);

  return (
    <div className="desk">
      <aside className="col queue" aria-label="Your files">{queue}</aside>
      <section className="col file" ref={column} aria-label="The file">
        <header className="file-head">
          <p className="back"><Link href="/">All files</Link></p>
          <p className="title"><strong>{name}</strong> <span>from {sub.broker.name} at {sub.broker.firm}</span></p>
          <Link className="record" href={`/case/${id}/record`}>Record</Link>
          {mark && <button className="link way" ref={way} onClick={back}>Back to where you were<kbd aria-hidden="true">Esc</kbd></button>}
          <div className="tabs" role="tablist" aria-label="Views of this file" onKeyDown={move}>
            {tabs.map(([t, label, n], i) => (
              <button key={t} data-key={i + 1} aria-keyshortcuts={`${i + 1}`} id={`view-${t}`} role="tab" aria-selected={t === tab} aria-controls={`panel-${t}`} tabIndex={t === tab ? 0 : -1} onClick={() => pick(t)}>{label}{n !== null && <span> {n}</span>}</button>
            ))}
          </div>
        </header>
        <div id="panel-matters" role="tabpanel" aria-labelledby="view-matters" hidden={tab !== "matters"}><Matters {...{ view, step, runError, show, act, setHot }} run={(steps) => run(steps, true)} /></div>
        <div id="panel-docs" role="tabpanel" aria-labelledby="view-docs" hidden={tab !== "docs"}><Documents docs={docs} mark={mark} /></div>
        <div id="panel-facts" role="tabpanel" aria-labelledby="view-facts" hidden={tab !== "facts"}>{state.reader ? <Facts {...{ view, show, act, mark }} /> : <p className="soft">The facts show here once the documents are read.</p>}</div>
        <div id="panel-emails" role="tabpanel" aria-labelledby="view-emails" hidden={tab !== "emails"}><Emails view={view} show={show} /></div>
      </section>
      <section className="col act" id="next" aria-label="Next step"><NextStep view={view} busy={step !== null} act={act} next={next} hot={hot} emails={emails} /></section>
      <Jump label={stepTitle(view, step !== null)} />
    </div>
  );
}

/** On a phone the next step sits below the file, so this stays in reach until it's on screen. */
function Jump({ label }: { label: string }) {
  const [away, setAway] = useState(true);
  useEffect(() => {
    const el = document.getElementById("next");
    if (!el) return;
    const watch = new IntersectionObserver(([e]) => setAway(!e.isIntersecting), { rootMargin: "0px 0px -20% 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return away ? <div className="jump"><a className="btn main" href="#next">{label}</a></div> : null;
}
