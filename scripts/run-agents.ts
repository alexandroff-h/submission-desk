/**
 * Runs all three agents on every sample and prints what came out.
 *   npm run agents            uses the key in .env.local
 *   npm run agents -- --save  also saves the answers, for the recorded mode
 *   npm run agents -- marlow-bakery           runs only that sample, and pays for it again
 * Live answers are kept in .data/agents-run.json as they come in, so a run that
 * stops goes on where it was, and nothing is paid for twice.
 * A run that covers every sample writes fixtures/checks.json, which the Agents page shows.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Held } from "../lib/policy-system";
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: the key may already be set in the terminal.
}
const { defaults } = await import("../config/guide");
const { AgentError, agentMode, runStep } = await import("../lib/agents");
const { people } = await import("../config/client");
const { viewOf } = await import("../lib/case");
const { isSofter } = await import("../lib/rules");
const { stepNames } = await import("../lib/types");
const { version } = await import("../lib/version");
const { identity } = await import("../lib/policy-system");
const { expected, everySample } = await import("../test/samples");

const mode = agentMode();
console.log(mode === "live" ? "Live: calling the model.\n" : "Recorded: no API key found, so no model is called.\n");
type Row = Awaited<ReturnType<typeof check>>;
const keep = process.env.RUN_FILE || ".data/agents-run.json";
let kept: { version: string; answers: Record<string, unknown>; rows: Record<string, Row> } = { version, answers: {}, rows: {} };
try {
  const before = JSON.parse(readFileSync(keep, "utf8"));
  if (before.version === version) kept = before;
} catch {
  // Nothing kept yet.
}

async function check([key, want]: [string, (typeof expected)[string]]) {
  const all = everySample();
  let self: Held = all.find((h) => h.submission.id === key.split("+")[0])!;
  if (key.endsWith("+reply")) self = { ...self, state: { ...self.state, replies: [self.submission.sampleReply!] } };
  const started = Date.now();
  for (const step of stepNames) self = { ...self, state: await runStep(step, self, all, defaults) };
  const { reader, checker, triage } = self.state;
  const { rules } = viewOf(self, all, people[0], defaults);
  const found = reader!.facts.filter((f) => f.found).length;
  const quotes = found === reader!.facts.length;
  const ok = triage!.recommendation === want.outcome && !isSofter(triage!.recommendation, rules!.floor) && quotes;
  const [sent, written] = (["inputTokens", "outputTokens"] as const).map((k) => stepNames.reduce((n, s) => n + self.state[s]!.run[k], 0));
  console.log(`${ok ? "ok   " : "CHECK"} ${key}: ${triage!.recommendation} (expected ${want.outcome}), guide check ${rules!.floor}, ${checker!.issues.length} open, ${quotes ? "all quotes found" : "a quote is missing"}, ${((Date.now() - started) / 1000).toFixed(0)} s, ${sent} tokens in, ${written} out`);
  if (mode === "live") {
    const { run: checkerRun, ...checkerOutput } = checker!;
    const { run: triageRun, ...triageOutput } = triage!;
    kept.answers[key] = {
      reader: { output: { facts: reader!.facts.map(({ found: _, ...f }) => f) }, toolCalls: [] },
      checker: { output: checkerOutput, toolCalls: checkerRun.toolCalls },
      triage: { output: triageOutput, toolCalls: triageRun.toolCalls },
    };
  }
  const row = { key, name: identity(self).name + (key.endsWith("+reply") ? ", with reply" : ""), tests: want.tests, expected: want.outcome, got: triage!.recommendation, guide: rules!.floor, found, quotes: reader!.facts.length, ok };
  if (mode === "live") {
    kept.rows[key] = row;
    mkdirSync(".data", { recursive: true });
    writeFileSync(keep, JSON.stringify(kept, null, 1));
  }
  return row;
}

/** A new account has low limits for each minute, and one failed call shouldn't cost the whole run. */
async function patiently(job: [string, (typeof expected)[string]], tries = 3): ReturnType<typeof check> {
  try {
    return await check(job);
  } catch (e) {
    if (mode !== "live" || tries < 2 || !(e instanceof AgentError) || /key was refused|out of credit|spend limit/.test(e.message)) throw e;
    console.log(`again in a minute: ${job[0]}. ${e.message}`);
    await new Promise((r) => setTimeout(r, 60_000));
    return patiently(job, tries - 1);
  }
}

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const order = Object.keys(expected);
const unknown = only.filter((k) => !order.includes(k));
if (unknown.length) throw new Error(`No such sample: ${unknown.join(", ")}`);
const done = only.length || mode !== "live" ? [] : Object.values(kept.rows);
if (done.length) console.log(`${done.length} answered before by this version, so not paid for again.\n`);
const jobs = Object.entries(expected).filter(([k]) => (only.length ? only.includes(k) : !done.some((r) => r.key === k)));
const results: Row[] = [...done];
await Promise.all([0, 1, 2].map(async () => { for (let job = jobs.shift(); job; job = jobs.shift()) results.push(await patiently(job)); }));

if (results.length === order.length) {
  if (mode === "live" && process.argv.includes("--save")) {
    const all = JSON.parse(readFileSync("fixtures/recorded.json", "utf8"));
    writeFileSync("fixtures/recorded.json", JSON.stringify({ ...all, ...kept.answers }, null, 1));
    console.log("\nSaved to fixtures/recorded.json.");
  }
  results.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  writeFileSync("fixtures/checks.json", JSON.stringify({ at: new Date().toISOString(), mode, version, rows: results }, null, 1) + "\n");
}
const wrong = results.filter((r) => !r.ok).length;
console.log(wrong ? `\n${wrong} to look at.` : results.length === order.length ? "\nAll samples came out as expected." : "\nAs expected.");
process.exitCode = wrong ? 1 : 0;
