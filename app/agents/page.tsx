import type { Metadata } from "next";
import Link from "next/link";
import { Approve } from "@/app/components/approve";
import { SwitchTo } from "@/app/components/switch-to";
import { client, people } from "@/config/client";
import { releases } from "@/config/releases";
import checks from "@/fixtures/checks.json";
import { outcomeLabel, stamp } from "@/lib/format";
import type { Outcome } from "@/config/guide";
import { MODEL } from "@/lib/model";
import { currentPerson } from "@/lib/person";
import { getSettings } from "@/lib/store";
import { version as agentsVersion, versionOf } from "@/lib/version";
import { workspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Agents" };

const agents = [
  ["Reader", "Reads the mail, the PDFs and unusual tables, and types out scans. Plain code reads an ordinary spreadsheet.", "Gives the words that prove each fact, and the code looks them up. Can't settle a disagreement or fill a gap."],
  ["Checker", "Finds gaps, conflicts and other brokers, and drafts the message.", "Can't send anything. An assistant approves the message. The first reply isn't this agent's: plain code fills in fixed sentences."],
  ["Triage", "Compares the file with the rules and suggests one next step.", "Can't quote, decline or refer. The rule check is plain code and warns when it goes softer than the rules. It takes one thing from this agent: whether a red-flag word is about the business. A person sees that line. When both agree on a red flag and a quick look is enough, the broker gets a warning in fixed sentences, and an underwriter still decides."],
];

export default async function AgentsPage() {
  const [person, { settings, log, approvals = [] }] = await Promise.all([currentPerson(), workspace().then(getSettings)]);
  const chief = people.find((p) => p.role === "chief")!;
  const version = versionOf(settings);
  const yes = approvals.find((a) => a.version === agentsVersion);
  // Two things can be newer than the test: the agents themselves, or only the rules.
  const stale = checks.version !== agentsVersion ? "agents" : version !== agentsVersion ? "rules" : "";
  const by = (v: string) => { const a = approvals.find((x) => x.version === v); return a ? `${a.who}, ${stamp(a.at)}` : (releases.find((r) => r.version === v)?.approvedBy ?? "Not yet"); };
  const live = checks.mode === "live";
  const passed = checks.rows.filter((r) => r.ok).length;
  return (
    <div className="page">
      <div className="page-head"><div><h1>Agents</h1><p>What they may do, how they're tested, and who approves a change. For {client.short}'s compliance lead.</p></div></div>
      <section className="block approval" id="approval">
        <h2>{yes ? `Agents approved by ${yes.who}` : "The agents wait for a person's approval"}</h2>
        <p>A person approves every change to the agents, and every change to the rules. The agents can't change either.</p>
        <dl className="sum">
          <div><dt>Version in use</dt><dd>{version}, on {MODEL}</dd></div>
          <div><dt>Tested</dt><dd>{stale === "agents" ? "Not yet, because the agents changed after the last test" : stale ? `${live ? "With live answers" : "Only with saved answers"}, before the last rule change` : live ? `With live answers, ${stamp(checks.at)}` : "Only with saved answers, not with the live model"}</dd></div>
          <div><dt>Agents</dt><dd>{yes ? `Approved by ${yes.who}, ${stamp(yes.at)}` : "Not approved yet. The demo runs them anyway, and a real desk wouldn't"}</dd></div>
          <div><dt>Rules</dt><dd>{log[0] ? `Last change approved by ${log[0].who}, ${stamp(log[0].at)}` : "As we set them up. Nobody has changed them"}</dd></div>
        </dl>
        {!yes && <div className="actions">{person.role === "chief" ? <Approve version={agentsVersion} /> : <SwitchTo person={chief} />}</div>}
      </section>
      <section className="block">
        <h2>What each one does</h2>
        <div className="scroll"><table className="tests stack"><thead><tr><th>Agent</th><th>Does</th><th>Limits</th></tr></thead><tbody>{agents.map(([n, d, l]) => <tr key={n}><td><b>{n}</b></td><td>{d}</td><td>{l}</td></tr>)}</tbody></table></div>
      </section>
      <section className="block">
        <h2>{live ? "Latest test" : "Latest check, without a live model"}: {passed} of {checks.rows.length} came out as expected</h2>
        <p style={{ marginBottom: "0.75rem" }}>
          {stamp(checks.at)}, {checks.mode === "live" ? "with live answers from the model" : "with saved answers. It checks the rules and the sources, not how the model does"}.{" "}
          {stale && <b>The {stale} changed after this test. Run it again.</b>}
        </p>
        <div className="scroll">
          <table className="tests">
            <thead><tr><th>Submission</th><th>Tests</th><th>Should be</th><th>Agents said</th><th>Rule check</th><th>Quotes found</th></tr></thead>
            <tbody>{checks.rows.map((r) => <tr key={r.key}><td>{r.name}</td><td>{r.tests}</td><td>{outcomeLabel[r.expected as Outcome]}</td><td><b>{outcomeLabel[r.got as Outcome]}</b>{!r.ok && ", look at this one"}</td><td>{outcomeLabel[r.guide as Outcome]}</td><td>{r.found} of {r.quotes}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="block">
        <h2>Changes and approvals</h2>
        <p style={{ marginBottom: "0.75rem" }}>The version changes when one word of the instructions, the rules or the model changes. Every record of a live run names the version it used.</p>
        <div className="scroll">
          <table className="tests">
            <thead><tr><th>Version</th><th>Date</th><th>What changed</th><th>Approved by</th></tr></thead>
            <tbody>{log.map((c) => <tr key={c.at}><td><b>{c.version}</b></td><td className="date">{c.at.slice(0, 10)}</td><td>Only the rules. {c.changes.join(". ")}</td><td>The rule: {c.who}, {stamp(c.at)}</td></tr>)}{releases.map((r) => <tr key={r.version}><td><b>{r.version}</b></td><td className="date">{r.date}</td><td>{r.what}</td><td>{by(r.version) === "Not yet" ? "Not yet" : `The agents: ${by(r.version)}`}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="block">
        <h2>Explaining a decision</h2>
        <p>Open any <Link href="/records">record</Link>. It shows the information used, the suggestion with the guideline behind it, who decided, and why. A red-flag decline says so when the rule filled in the reason.</p>
      </section>
    </div>
  );
}
