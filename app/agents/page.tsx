import type { Metadata } from "next";
import Link from "next/link";
import { client } from "@/config/client";
import { releases } from "@/config/releases";
import checks from "@/fixtures/checks.json";
import { outcomeLabel, stamp } from "@/lib/format";
import type { Outcome } from "@/config/guide";
import { MODEL } from "@/lib/model";
import { getSettings } from "@/lib/store";
import { release, version as tested, versionOf } from "@/lib/version";
import { workspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Agents" };

const agents = [
  ["Reader", "Reads the mail, the PDFs and unusual tables. Plain code reads an ordinary spreadsheet.", "Gives the words that prove each fact, and the code looks them up. Can't settle a disagreement or fill a gap."],
  ["Checker", "Finds gaps, conflicts and other brokers, and drafts the message.", "Can't send anything. An assistant approves the message."],
  ["Triage", "Compares the file with the rules and suggests one next step.", "Can't quote, decline or refer. The rule check, which uses no AI, warns when it goes softer than the rules."],
];

export default async function AgentsPage() {
  const { settings, log } = await getSettings(await workspace());
  const version = versionOf(settings);
  const live = checks.mode === "live";
  const passed = checks.rows.filter((r) => r.ok).length;
  return (
    <div className="page">
      <div className="page-head"><div><h1>Agents</h1><p>What they may do, how they're tested, and who approves a change. For {client.short}'s compliance lead.</p></div></div>
      <section className="block">
        <h2>What each one does</h2>
        <div className="scroll"><table className="tests stack"><thead><tr><th>Agent</th><th>Does</th><th>Limits</th></tr></thead><tbody>{agents.map(([n, d, l]) => <tr key={n}><td><b>{n}</b></td><td>{d}</td><td>{l}</td></tr>)}</tbody></table></div>
      </section>
      <section className="block">
        <h2>{live ? "Latest test" : "Latest check, without a live model"}: {passed} of {checks.rows.length} came out as expected</h2>
        <p style={{ marginBottom: "0.75rem" }}>
          {stamp(checks.at)}, {checks.mode === "live" ? "with live answers from the model" : "with saved answers. It checks the rules and the sources, not how the model does"}.{" "}
          {checks.version !== version && <b>The agents changed after this test. Run it again.</b>}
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
        <p style={{ marginBottom: "0.75rem" }}>
          In use now: version <b>{version}</b> on {MODEL}. {version !== tested ? `${log[0]?.who ?? "Someone"} changed the rules, so this version isn't tested yet. ` : release ? (release.approvedBy ? `Approved by ${release.approvedBy}.` : `${live && checks.version === version ? "Tested with the live model" : "Not tested with the live model yet"}, and waiting for ${client.short}'s approval.`) : "This version isn't on the list below, so nobody has tested or approved it."} The version changes when one word of the instructions, the rules or the model changes. Every record of a live run names the version it used.
        </p>
        <div className="scroll">
          <table className="tests">
            <thead><tr><th>Version</th><th>Date</th><th>What changed</th><th>Approved by</th></tr></thead>
            <tbody>{releases.map((r) => <tr key={r.version}><td><b>{r.version}</b></td><td>{r.date}</td><td>{r.what}</td><td>{r.approvedBy ?? "Not yet"}</td></tr>)}</tbody>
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
