"use client";
import { levelText } from "@/lib/advice";
import type { CaseView } from "@/lib/case";
import { docName } from "@/lib/evidence";
import { money, outcomeLabel, stamp, sentence } from "@/lib/format";
import { headline, plain } from "@/lib/headline";
import { isSofter, openRules } from "@/lib/rules";
import { spotsFor, type Spot } from "@/lib/proof";
import { stepNames, type CheckedFact, type StepName } from "@/lib/types";
import { Letter } from "./letter";
import { stepText } from "./prepare";
import { Card, Questions } from "./questions";
import type { Act } from "./send";

export type Show = (at: Spot) => void;
type Props = { view: CaseView; step: StepName | null; runError: string; show: Show; act: Act; run: (steps: StepName[]) => Promise<void>; setHot: (title: string | null) => void };

export function Matters({ view, step, runError, show, act, run, setHot }: Props) {
  const { state, rules, facts, mode, anchors, suggested, outcome, open } = view;
  const { triage } = state;
  const { mine } = view;
  const again = mine && mode === "live";
  if (!triage || step) {
    return (
      <>
        <h1>{step ? "Being prepared" : "Not prepared yet"}</h1>
        <p className="lead">You can read the documents meanwhile.</p>
        <ol className="working" aria-live="polite">
          {stepNames.map((s) => {
            const now = step === s ? "now" : (step ? stepNames.indexOf(s) < stepNames.indexOf(step) : state[s]) ? "done" : "wait";
            return <li key={s} data-state={now}><span>{stepText[s]}</span><span>{now === "now" ? "Working" : now === "done" ? "Done" : "Next"}</span></li>;
          })}
        </ol>
        <FirstReply view={view} />
        {runError && <div className="warn" role="alert"><p>{runError}</p>{again && <button className="link" onClick={() => run(stepNames.filter((s) => !state[s]))}>Run the agents again</button>}</div>}
      </>
    );
  }

  const changed = Boolean(state.stale || state.brokerNamed || state.settled?.length);
  const asks = openRules(rules);
  const stops = anchors.filter((a) => a.stops && !a.asks);
  const softer = rules && suggested && isSofter(suggested, rules.floor);
  // The one thing no rule can check: whether the industry fits. It gets a card of its own when the file rests on it.
  const alone = !state.final && ((outcome === "quote" && "A1") || (outcome === "decline" && rules?.floor !== "decline" && "D1"));
  const judged = alone ? triage.reasons.find((r) => r.guideline === alone) : undefined;
  const fits = anchors.filter((a) => !a.stops && !a.asks && !(judged && a.label === "Business"));
  const cleared = state.final ? [] : clearedLines(view);
  const business = anchors.find((a) => a.label === "Business")?.fact;
  const questions = !state.final && open.length > 0 && <Questions {...{ view, mine, show, act, setHot }} />;
  // Live is on, yet a step used its saved answer: the model was out of reach or the limit was used up.
  const spare = mode === "live" && stepNames.some((s) => state[s]?.run.mode === "recorded");
  const quotes = state.reader!.facts;
  const found = quotes.filter((f) => f.found).length;

  return (
    <>
      <div className="arrive" key={triage.run.at + String(state.final?.at)}>
        <h1>{headline(view)}</h1>
        {state.final ? (
          <p className="lead">{state.final.by}, {stamp(state.final.at)}. {sentence(state.final.reason)}{state.final.suggested && <> The agents suggested “{outcomeLabel[state.final.suggested.outcome].toLowerCase()}”{state.final.suggested.now && `. After a person's changes it was “${outcomeLabel[state.final.suggested.now].toLowerCase()}”`}, {state.final.suggested.sure}% sure.</>}</p>
        ) : softer ? (
          <p className="lead">{rules.hits.filter((h) => h.outcome === rules.floor).map((h) => h.text).join(" ")}</p>
        ) : changed ? (
          <p className="lead">{asks.length ? asks.map((h) => h.text).join(" ") : open.length ? open[0].detail : settledText(view)}</p>
        ) : (
          <p className="lead">{plain(triage.summary)} {open.length !== 1 && outcome !== "quote" && plain(triage.next)}</p>
        )}
        {view.confidence && !state.final && (
          <div className="sure" data-level={view.confidence.level}>
            <p><b>{outcomeLabel[suggested!]}, {view.confidence.score}% sure.</b> {levelText[view.confidence.level]}.{view.confidence.reasons.some((r) => r.points !== undefined) && <span className="soft"> It starts at 97, and these take points off.</span>}</p>
            <ul className="reasons">{view.confidence.reasons.map((r) => <li key={r.text}>{r.points !== undefined && <span className="points">{"\u2212"}{r.points}</span>}<div>{r.text} <See at={r.see} show={show} /></div></li>)}</ul>
          </div>
        )}
      </div>

      <FirstReply view={view} />
      {spare && !state.final && <p className="note">The live model isn't available right now, so this shows a saved answer.</p>}
      {runError && <div className="warn" role="alert"><p>{runError}</p>{again && <button className="link" onClick={() => run(["checker", "triage"])}>Run the agents again</button>}</div>}
      {softer && <div className="warn"><p><b>The agents suggested something else: {outcomeLabel[suggested].toLowerCase()}.</b> The rules are stricter, so the rules count.</p>{!changed && again && <button className="link" onClick={() => run(["triage"])}>Let the agents read it again</button>}</div>}
      {changed && !state.final && again && <p className="note"><button className="link" onClick={() => run(["checker", "triage"])}>Run the agents again with your change</button></p>}

      {outcome !== "decline" && questions}

      {stops.length > 0 && (
        <section className="rest">
          <h2>{outcome === "decline" ? "Why it doesn't fit" : "Why it goes higher"}</h2>
          {stops.map((a) => <Card key={a.label} view={view} fact={a.label === "Where" ? placeOutside(view) ?? a.fact : a.fact} title={a.label === "Business" && !rules?.hits.some((h) => h.id === "D1") ? "The industry isn't on the list" : a.note} show={show} said={a.said} />)}
        </section>
      )}

      {outcome === "decline" && questions}

      {((judged && outcome === "quote") || cleared.length > 0) && (
        <section className="rest">
          <h2>Check {(judged && outcome === "quote" ? 1 : 0) + cleared.length > 1 ? "these" : "this one"} yourself</h2>
          <p className="note">Only the agent judged {(judged && outcome === "quote" ? 1 : 0) + cleared.length > 1 ? "them" : "it"}. No rule can.</p>
          {cleared.map((c) => <Card key={c.line.doc + c.line.line} view={view} title={`${c.words.map((w) => `“${w}”`).join(" and ")} ${c.words.length > 1 ? "are red-flag words" : "is a red-flag word"}. ${c.why.join(" ")}`} show={show} said={c.line} />)}
          {judged && outcome === "quote" && <Card view={view} fact={business} title={plain(judged.text)} show={show} />}
        </section>
      )}

      {fits.length > 0 && (
        <section className="rest">
          <h2>What fits</h2>
          <dl className="fits">
            {fits.map((a) => (
              <div key={a.label}><dt>{a.label}</dt><dd>{a.value}<small>{a.note}</small></dd><dd><SourceButton view={view} fact={a.fact} show={show} /></dd></div>
            ))}
          </dl>
        </section>
      )}

      <Checks view={view} show={show} summary={found === quotes.length ? `All ${quotes.length} quotes were found word for word in the documents` : `${quotes.length - found} of ${quotes.length} values couldn't be found in the documents`} />
      {facts.some((f) => f.by) && <p className="note">{facts.filter((f) => f.by).length === 1 ? "One value was" : `${facts.filter((f) => f.by).length} values were`} typed by a person. See All facts.</p>}
    </>
  );
}

/** What the broker heard without a person, so nobody has to wonder. */
function FirstReply({ view }: { view: CaseView }) {
  const sent = view.state.receipts ?? [];
  const first = (r: (typeof sent)[number], i: number) => !r.round && !sent.slice(0, i).some((x) => !x.early);
  return sent.map((r, i) => (
    <details className="checks" key={r.at}>
      <summary>{r.early ? (r.round ? "A short automatic reply went out" : "A short first reply went out") : first(r, i) ? "The first reply went out" : "Another automatic reply went out"}{r.seconds !== undefined && `, ${r.seconds} ${r.seconds === 1 ? "second" : "seconds"} after the ${r.round ? "broker's reply" : "email"} came`}. <span>Read it</span></summary>
      <Letter body={r.body} id={view.submission.id} />
      <p className="note">Nobody approved this one. Its sentences are fixed, and the Rules page can turn it off. The demo sends nothing.</p>
    </details>
  ));
}

const settledText = (v: CaseView) => {
  const what = v.state.brokerNamed ? `The insured named ${v.submission.broker.firm}.` : v.facts.some((f) => f.by) ? "A value was typed by hand." : "A person settled the question.";
  const goes = v.route ? ` ${v.route.why}.` : "";
  return `${what}${v.outcome === "decline" ? "" : goes}`;
};

/** Red-flag words that the agent read as not about this business. Words on one line share a card. */
const clearedLines = (v: CaseView) => {
  const cards: { line: { doc: string; line: string }; words: string[]; why: string[] }[] = [];
  for (const c of (v.rules?.cleared ?? []).filter((c) => !c.by))
    for (const line of c.lines) {
      const same = cards.find((x) => x.line.doc === line.doc && x.line.line === line.line);
      if (same) { same.words.push(c.word); if (!same.why.includes(c.why)) same.why.push(c.why); }
      else cards.push({ line, words: [c.word], why: [c.why] });
    }
  return cards;
};

/** The address that breaks the list of states, when there are several. */
const placeOutside = (v: CaseView) => {
  const hit = v.rules?.hits.find((h) => / is in /.test(h.text));
  return v.facts.find((f) => f.field === "address" && f.location && hit?.text.startsWith(f.location));
};

export function SourceButton({ view, fact, show }: { view: CaseView; fact?: CheckedFact; show: Show }) {
  if (!fact) return null;
  if (fact.by) return <span className="soft small">Typed by {fact.by}</span>;
  const doc = [...view.submission.docs, ...view.state.replies].find((d) => d.id === fact.doc);
  return doc ? <button className="source" onClick={() => show({ label: docName(doc), doc: fact.doc, quote: fact.quote, field: fact.field })}>{docName(doc)}</button> : null;
}

/** The places that prove one reason, a button for each. */
const See = ({ at, show }: { at: Spot[]; show: Show }) => at.length > 0 && <span className="see">{at.map((s) => <button key={JSON.stringify(s)} className="source" onClick={() => show(s)}>{s.label}</button>)}</span>;

/** How the suggestion came about, for anyone who wants to look. */
function Checks({ view, summary, show }: { view: CaseView; summary: string; show: Show }) {
  const { state, rules } = view;
  const docs = [...view.submission.docs, ...state.replies];
  const title: Record<StepName, string> = { reader: "Reader", checker: "Checker", triage: "Triage" };
  return (
    <details className="checks">
      <summary>{summary}. <span>How this was checked</span></summary>
      {state.triage!.reasons.length > 0 && <div><b>Why the agents suggest “{outcomeLabel[state.triage!.recommendation].toLowerCase()}”</b><ul>{state.triage!.reasons.map((r, i) => <li key={i}>{plain(r.text)} <See at={spotsFor(r.guideline, view.facts, rules, docs)} show={show} /></li>)}</ul></div>}
      {stepNames.map((s) => {
        const run = state[s]?.run;
        if (!run) return null;
        return (
          <div key={s}>
            <b>{title[s]}</b> <span className="soft">{run.mode === "live" ? `${run.model}, ${(run.ms / 1000).toFixed(1)} seconds, ${(run.inputTokens + run.outputTokens).toLocaleString("en-US")} tokens` : "saved answer"}</span>
            {s === "reader" && <p>Plain code read {state.reader!.facts.filter((f) => f.code).length} of the values from the spreadsheet, with no AI. It also looks up every quote the agent gives, and checks that numbers and dates are in it.</p>}
            {run.toolCalls.map((t, i) => (
              <details key={i}>
                <summary>{t.name === "search_submissions" ? `Searched our submissions for ${(t.input as { name: string }).name}` : run.mode === "live" ? "Read the rules" : "Read the rules, as they were when this answer was saved"}</summary>
                <pre>{t.result}</pre>
              </details>
            ))}
          </div>
        );
      })}
      <div>
        <b>Rule check</b> <span className="soft">plain code{rules?.cleared.length ? `, with the agent's reading of ${rules.cleared.map((c) => `“${c.word}”`).join(" and ")}` : ", no AI"}</span>
        {rules?.hits.length ? <ul>{rules.hits.map((h) => <li key={h.id + h.text}>{h.text} <See at={spotsFor(h.id, view.facts, { ...rules, hits: [h] }, docs)} show={show} /></li>)}</ul> : <p>{`Nothing stops a quote. ${money(view.totalValue)} is within an underwriter's limit.`}</p>}
      </div>
    </details>
  );
}
