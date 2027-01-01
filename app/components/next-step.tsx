"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { roleGroup, roles } from "@/config/client";
import { askBroker, draftQuote, flagReason, roleThen, whyNoQuote } from "@/lib/advice";
import type { CaseView } from "@/lib/case";
import { amount as read } from "@/lib/facts";
import { money, stamp } from "@/lib/format";
import { firstName } from "@/lib/headline";
import { forget, isIn, placeIn, putIn, startMail, takeOut, type Mail } from "@/lib/mail";
import { holder } from "@/lib/types";
import { alreadyAsked } from "@/lib/receipt";
import { focusOn } from "./focus";
import { Key } from "./key";
import { Letter } from "./letter";
import { Message } from "./message";
import type { Act } from "./send";
import { SwitchTo } from "./switch-to";

type Props = { view: CaseView; act: Act };
type Next = { id: string; name: string } | null;

/** Runs one action at a time and keeps its error next to the button. */
function useAct(act: Act) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const go = async (url: "act" | "reply", body: unknown) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    const said = await act(url, body);
    running.current = false;
    setError(said);
    setBusy(false);
    if (!said) focusOn("#next h2");
  };
  return { error, setError, busy, go };
}

/** The step in a few words, for the button that leads to it on a phone. */
export function stepTitle({ state, person, submission, outcome, flagged, open, mine, holder: has }: CaseView, busy: boolean) {
  if (state.stage === "closed") return "See the decision";
  if (state.stage === "broker") return person.role === "assistant" ? "Add the reply" : "Waiting for the broker";
  if (!mine) return `With ${has?.name ?? roleGroup[holder[state.stage]!].toLowerCase()}`;
  if (person.role !== "assistant") return flagged ? "Confirm the decline" : "Decide";
  if (busy || !state.triage) return "Next step";
  if (outcome === "ask" && open.length && open.every((o) => alreadyAsked(o, state))) return "Wait for the reply";
  return outcome === "ask" ? `Write to ${firstName(submission.broker.name)}` : "Pass it on";
}

const Panel = ({ children, bar }: { children: React.ReactNode; bar?: React.ReactNode }) => (
  <>
    <div className="in">{children}</div>
    {bar && <div className="bar">{bar}</div>}
  </>
);
/** N moves to the main button. Enter presses it. */
const step = { "aria-keyshortcuts": "n" };
const Failed = ({ error }: { error: string }) => (error ? <p className="error" role="alert">{error}</p> : null);

export function NextStep({ view, act, busy, next, hot }: Props & { busy: boolean; next: Next; hot: string | null }) {
  const { state, person } = view;
  if (state.stage === "closed") return <Closed view={view} act={act} next={next} />;
  if (state.stage === "broker" ? person.role !== "assistant" : !view.mine) return <Elsewhere view={view} act={act} next={next} />;
  if (state.stage === "broker") return <AddReply view={view} act={act} next={next} />;
  if (person.role === "assistant") return !state.triage || busy ? <Panel><h2>Next step</h2><p className="to">It shows here when the agents finish.</p></Panel> : <Check key={state.triage.run.at} view={view} act={act} hot={hot} />;
  return <Decide key={state.handover?.at ?? "first"} view={view} act={act} />;
}

/** Someone else has the next step. A colleague in the same role can take the file over. */
function Elsewhere({ view, act, next }: Props & { next: Next }) {
  const { state, person, team, holder: has } = view;
  const role = holder[state.stage]!;
  const broker = state.stage === "broker";
  const who = has ?? (broker ? view.to.assistant : team.find((p) => p.role === role)!);
  const { error, busy, go } = useAct(act);
  return (
    <Panel
      bar={
        <>
          <Failed error={error} />
          {next && <Link className="btn main" {...step} href={`/case/${next.id}`}>Next: {next.name}<Key k="n" /></Link>}
          {!broker && has?.role === person.role && <button className="btn" data-key="t" data-press="focus" aria-keyshortcuts="t" aria-disabled={busy} onClick={() => go("act", { type: "take" })}>Take it over<Key k="t" /></button>}
          <SwitchTo person={who} />
        </>
      }
    >
      <h2>{broker ? "Waiting for the broker" : `With ${has?.name ?? roleGroup[role].toLowerCase()}`}</h2>
      <p className="to">{broker ? `${state.asked!.auto ? "The automatic reply" : state.asked!.by} asked for more on ${stamp(state.asked!.at)}.` : `${has ? `${has.title}. ` : ""}The next step is theirs.`}</p>
      {state.policy && <p className="note">The draft in the policy system is {state.policy.submissionNumber}.</p>}
    </Panel>
  );
}

const Handover = ({ view: { state, submission } }: { view: CaseView }) => {
  const h = state.handover?.by === submission.broker.name && !state.handover.check ? undefined : state.handover;
  const d = state.dispute;
  return (
    <>
      {h && <div className="handover"><b>{h.by} {h.check ? "asks for a person to check" : h.back ? "sent this back" : "referred this to you"}</b><p>{h.reason}</p></div>}
      {d && <div className="handover"><b>{submission.broker.name} asks for a second look</b><p>{d.text}</p><p className="soft">{d.earlier.by} declined it: {d.earlier.reason}</p></div>}
    </>
  );
};

/** Assistant: send the questions to the broker, or pass the file on. */
function Check({ view, act, hot }: Props & { hot: string | null }) {
  const { state, outcome, open, submission: sub } = view;
  const draft = state.checker?.email;
  const listed = (state.checker?.issues ?? []).map((i) => i.title);
  const [subject, setSubject] = useState(draft?.subject ?? `Question about ${sub.subject}`);
  const [mail, setMail] = useState<Mail>(() => {
    const mail = startMail(draft?.body ?? "", draft ? listed : []);
    // What the first reply asked for isn't asked twice.
    return (state.handover?.check ? [] : open.filter((o) => alreadyAsked(o, state))).reduce((m, o) => takeOut(m, o.title), mail);
  });
  // The broker says that the files have the answer. Then the same question again, from a person, is the other way out.
  const told = state.handover?.check ? [] : open.filter((o) => alreadyAsked(o, state));
  // The draft doesn't always show where a question is. Then only the person can see that it's still there.
  const unsure = told.some((o) => mail.asks.includes(o.title));
  // The file decides which panel shows, until the person picks the other one.
  const [choice, setChoice] = useState<{ writing: boolean; when: typeof outcome } | null>(null);
  const writing = choice?.when === outcome ? choice.writing : outcome === "ask";
  const { error, busy, go } = useAct(act);
  const { person: to, why } = view.route!;
  const answered = mail.asks.find((t) => !open.some((o) => o.title === t) && isIn(mail, t));
  // The person reworded this one, or the draft doesn't show where it is, so only they can take it out.
  const loose = mail.asks.find((t) => !open.some((o) => o.title === t) && !isIn(mail, t));
  // A question can come back, or a rule can add one, after the message was written.
  const absent = open.filter((o) => !mail.asks.includes(o.title) && !told.includes(o));
  const pass = (label: string, main: boolean) => <button className={main ? "btn main" : "btn"} {...(main && step)} aria-disabled={busy} onClick={() => go("act", { type: "pass" })}>{label}{main && <Key k="n" />}</button>;
  const allTold = outcome === "ask" && open.length > 0 && told.length === open.length;
  const writeInstead = (
    <button
      className="btn"
      onClick={() => {
        // Whoever writes although everything was asked wants to ask it again, so the questions go back in.
        if (allTold && !told.some((o) => mail.asks.includes(o.title))) setMail(startMail(draft?.body ?? "", draft ? listed : []));
        setChoice({ writing: true, when: outcome });
        focusOn("#next h2");
      }}
    >
      Write to the broker instead
    </button>
  );
  if (allTold && choice?.when !== outcome)
    return (
      <Panel
        bar={
          <>
            <Failed error={error} />
            <button className="btn main" {...step} aria-disabled={busy} onClick={() => go("act", { type: "wait" })}>Wait for the reply<Key k="n" /></button>
            {writeInstead}
            {pass(`Pass to ${to.name} without waiting`, false)}
          </>
        }
      >
        <Handover view={view} />
        <h2>Wait for {sub.broker.name}</h2>
        <p className="to">The automatic reply already asked for everything that is still open.</p>
      </Panel>
    );
  if (writing)
    return (
      <Panel
        bar={
          <>
            <Failed error={error} />
            <button className="btn main" {...step} aria-disabled={busy} onClick={() => go("act", { type: "ask", subject, body: mail.body })}>Approve the message<Key k="n" /></button>
            {outcome === "ask" ? pass(`Pass to ${to.name} without asking`, false) : <button className="btn" onClick={() => { setChoice({ writing: false, when: outcome }); focusOn("#next h2"); }}>Don&apos;t write</button>}
            <p>The demo saves the message and sends nothing.</p>
          </>
        }
      >
        <Handover view={view} />
        <h2>Write to {sub.broker.name}</h2>
        <p className="to">{mail.body ? "Read it and change what you like." : "The agents had no question, so there is no draft."}</p>
        {told.length > 0 && <p className="note">The automatic reply already asked for {told.length === 1 ? "this" : "these"}: {told.map((o) => o.title).join(", ")}.{unsure && " If the message still asks it, take it out."}</p>}
        {absent.map((o) => (
          <p className="note" role="status" key={o.title}>The message doesn&apos;t ask this: {o.title}. <button className="link" onClick={() => { setMail(putIn(mail, o.title, mail.cut[o.title] ?? askBroker(o, view.settings), listed)); focusOn("#body"); }}>Add it</button></p>
        ))}
        {answered !== undefined ? (
          <p className="note" role="status">{mail.asks.length > 1 ? `This is already answered: ${answered}.` : "The question in this message is already answered."} <button className="link" onClick={() => { setMail(takeOut(mail, answered)); focusOn("#body"); }}>Take it out of the message</button></p>
        ) : loose !== undefined ? (
          <p className="note" role="status">This is already answered: {loose}. Check that the message doesn&apos;t still ask it. <button className="link" onClick={() => { setMail(forget(mail, loose)); focusOn("#body"); }}>It doesn&apos;t</button></p>
        ) : Object.keys(mail.cut).length > 0 && !absent.length && <p className="note" role="status">Check the subject and the first lines too.</p>}
        <div className="mail">
          <input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <Message id="body" label="Message" value={mail.body} onChange={(body) => setMail({ ...mail, body })} lit={hot === null ? undefined : (parts) => placeIn(parts, mail.words, hot)} />
        </div>
      </Panel>
    );
  return (
    <Panel
      bar={
        <>
          <Failed error={error} />
          {pass(`Pass to ${to.name}`, true)}
          {writeInstead}
        </>
      }
    >
      <Handover view={view} />
      <h2>Pass it to {to.name}</h2>
      <p className="to">{to.title}. {why}.</p>
      <p className="note">{outcome === "decline" ? "Nothing goes to the broker yet." : open.length ? "" : "Nothing is left to ask."} The draft in the policy system is made for you, so nobody keys it in.</p>
    </Panel>
  );
}

/** Assistant: put in what the broker sent back. */
function AddReply({ view, act, next }: Props & { next: Next }) {
  const { state, submission } = view;
  const live = view.mode === "live";
  const sample = submission.sampleReply && !state.replies.length;
  const { error, busy, go } = useAct(act);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go("reply", new FormData(e.currentTarget)); }}>
      <Panel
        bar={
          <>
            <Failed error={error} />
            {live && <button className="btn main" {...step} aria-disabled={busy}>{busy ? "Adding" : "Add the reply"}<Key k="n" /></button>}
            {sample && <button type="button" className={live ? "btn" : "btn main"} {...(!live && step)} aria-disabled={busy} onClick={() => { const f = new FormData(); f.set("sample", "1"); void go("reply", f); }}>Use the sample reply{!live && <Key k="n" />}</button>}
            {next && <Link className="btn quiet" href={`/case/${next.id}`}>Next: {next.name}</Link>}
          </>
        }
      >
        <h2>Waiting for {submission.broker.name}</h2>
        <p className="to">{state.asked!.auto && "The automatic reply already asked for everything that is open. "}{live ? "Add the reply when it comes. The agents read everything again." : sample ? "This runs without an API key, so only the sample reply works." : "To read a reply, the agents need an API key."}</p>
        {live && (
          <>
            <div className="f"><label htmlFor="note">Reply</label><textarea id="note" name="note" rows={5} /></div>
            <div className="f"><label htmlFor="files">Files</label><input id="files" name="files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.txt" /></div>
          </>
        )}
        <details><summary>What was asked</summary><Letter body={state.asked!.body} id={submission.id} /></details>
        {state.asked!.auto && <p className="note">{firstName(submission.broker.name)} can also say that the answer is in the files already. <Link href={`/ask/${submission.id}`}>See the broker&apos;s page</Link></p>}
      </Panel>
    </form>
  );
}

/** Underwriters: the decision is always a person's, with a reason. The quote is drafted, and the price is theirs. */
function Decide({ view, act }: Props) {
  const { state, facts, declineMessage } = view;
  const flag = view.flagged;
  // The red flag fills in the reason for a decline. For any other step the person writes their own.
  const filled = flag ? flagReason(view.rules) : "";
  const [decision, setDecision] = useState(flag ? "decline" : "");
  const [reason, setReason] = useState(filled);
  const choose = (d: string) => {
    setDecision(d);
    if (filled && d !== "decline" && reason === filled) setReason("");
    if (filled && d === "decline" && !reason) setReason(filled);
  };
  const [premium, setPremium] = useState("");
  const [deductible, setDeductible] = useState("");
  const [message, setMessage] = useState(declineMessage);
  // A correction can change what the rules say. Text that nobody touched follows it, and a decline that the flag had chosen is no longer chosen.
  const [was, setWas] = useState({ filled, declineMessage, flag });
  if (was.filled !== filled || was.declineMessage !== declineMessage || was.flag !== flag) {
    setWas({ filled, declineMessage, flag });
    // The flag can come back too, when the correction is undone.
    const back = !was.flag && flag && (decision === "" || decision === "decline");
    const chosen = back ? "decline" : was.flag && !flag && decision === "decline" ? "" : decision;
    if (chosen !== decision) setDecision(chosen);
    if (was.filled ? reason === was.filled : back && !reason) setReason(chosen === "decline" ? filled : "");
    if (message === was.declineMessage) setMessage(declineMessage);
  }
  const { error, setError, busy, go } = useAct(act);
  const { up, assistant } = view.to;
  const stop = whyNoQuote(view);
  const options = [
    { id: "quote", k: "q", label: "Quote", off: Boolean(stop) },
    { id: "decline", k: "d", label: "Decline", off: false },
    ...(up ? [{ id: "refer", k: "r", label: `Refer to ${firstName(up.name)}`, off: false }] : []),
    { id: "return", k: "b", label: "Send back", off: false },
  ];
  const draft = draftQuote(facts);
  const save = () => {
    const [price, own] = [read(premium), read(deductible)];
    if (decision === "quote" && premium.trim() && price === null) { setError("The premium has to be a number, such as 64,000."); return focusOn("#premium"); }
    if (decision === "quote" && deductible.trim() && own === null) { setError("The deductible has to be a number, such as 25,000. Leave it empty if there is none."); return focusOn("#deductible"); }
    return go("act", { type: "decide", decision, reason, ...(decision === "quote" && { premium: price ?? undefined, deductible: own }), ...(decision === "decline" && { message }) });
  };
  const label = { quote: "Save the quote", decline: flag ? "Confirm the decline" : "Save the decline", refer: `Refer to ${up?.name}`, return: `Send back to ${assistant.name}` }[decision] ?? "Save the decision";
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Panel
        bar={
          <>
            <Failed error={error} />
            <button className="btn main" {...step} disabled={!decision} aria-disabled={busy}>{label}{decision && <Key k="n" />}</button>
          </>
        }
      >
        <Handover view={view} />
        <h2>{flag ? "Confirm the decline" : "Your decision"}</h2>
        {flag && <p className="to">A word can mislead, so check that the flag is right.</p>}
        <fieldset className="opts" data-n={options.length}>
          <legend className="sr">Decision</legend>
          {options.map((o) => <label key={o.id}><input type="radio" data-key={o.k} data-then={o.id === "quote" ? "#premium" : "#reason"} aria-keyshortcuts={o.k} name="decision" value={o.id} checked={decision === o.id} disabled={o.off} aria-describedby={o.off ? "stop" : undefined} onChange={() => choose(o.id)} /><span>{o.label}</span>{!o.off && <kbd aria-hidden="true">{o.k.toUpperCase()}</kbd>}</label>)}
        </fieldset>
        {stop && <p className="note" id="stop">{stop}</p>}
        {decision === "quote" && (
          <div className="fade">
            <dl className="lines">{draft.lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            <div className="two">
              <div className="f"><label htmlFor="premium">Yearly premium, $</label><input id="premium" inputMode="decimal" autoComplete="off" value={premium} onChange={(e) => setPremium(e.target.value)} /></div>
              <div className="f"><label htmlFor="deductible">Deductible, $</label><input id="deductible" inputMode="decimal" autoComplete="off" value={deductible} onChange={(e) => setDeductible(e.target.value)} /></div>
            </div>
            <details><summary>{draft.conditions.length} conditions</summary><ul>{draft.conditions.map((c) => <li key={c}>{c}</li>)}</ul></details>
          </div>
        )}
        <div className="f"><label htmlFor="reason">{decision === "return" ? "What should they do" : "Why"}</label><textarea id="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /><p>Kept in the record with your name.</p></div>
        {decision === "decline" && (
          <div className="f fade"><label htmlFor="message">Message to {view.submission.broker.name}</label><div className="mail"><Message id="message" label={`Message to ${view.submission.broker.name}`} value={message} onChange={setMessage} /></div></div>
        )}
        {state.asked && <details><summary>What the broker was asked</summary><Letter body={state.asked.body} id={view.submission.id} /></details>}
      </Panel>
    </form>
  );
}

function Closed({ view, act, next }: Props & { next: Next }) {
  const { state, person, submission } = view;
  const f = state.final!;
  const { again } = view.to;
  const above = roles.indexOf(again.role) > roles.indexOf(roleThen(f, view.team));
  const [text, setText] = useState("");
  const { error, busy, go } = useAct(act);
  return (
    <Panel bar={<>{next && <Link className="btn main" {...step} href={`/case/${next.id}`}>Next: {next.name}<Key k="n" /></Link>}<Link className="btn" href={`/case/${submission.id}/record`}>See the record</Link></>}>
      <div role="status"><h2>{f.decision === "quote" ? "Quoted" : "Declined"}</h2><p className="to">By {f.by}, {stamp(f.at)}</p></div>
      <dl className="lines">
        {f.quote && <div><dt>Yearly premium</dt><dd>{money(f.quote.premium)}</dd></div>}
        {f.quote && f.quote.deductible !== null && <div><dt>Deductible</dt><dd>{money(f.quote.deductible)}</dd></div>}
        {state.policy && <div><dt>Policy system</dt><dd>{state.policy.quoteNumber ?? state.policy.submissionNumber}</dd></div>}
      </dl>
      {state.policy && <p><a href={`/api/cases/${submission.id}/export`} download>Download it as a spreadsheet</a></p>}
      {f.message && <details><summary>What the broker was told</summary><p className="sent">{f.message}</p></details>}
      {f.decision === "decline" && person.role === "assistant" && (
        <details>
          <summary>The broker disagrees</summary>
          <form onSubmit={(e) => { e.preventDefault(); void go("act", { type: "dispute", text }); }}>
            <div className="f"><label htmlFor="dispute">What {submission.broker.name} wrote</label><textarea id="dispute" rows={5} value={text} onChange={(e) => setText(e.target.value)} /><p>{above ? `It goes to ${again.name}, who is more senior than ${f.by}.` : `It goes to ${again.name}, because nobody is more senior than ${f.by}.`}</p></div>
            <Failed error={error} />
            <button className="btn main" aria-disabled={busy}>Ask for a second look</button>
          </form>
        </details>
      )}
    </Panel>
  );
}
