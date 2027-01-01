/**
 * Runs all three agents on every sample and prints what came out.
 *   npm run agents            uses the key in .env.local
 *   npm run agents -- --save  also saves the answers, for the recorded mode
 * Each run also writes fixtures/checks.json, which the Agents page shows.
 */
import { readFileSync, writeFileSync } from "node:fs";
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
const saved = JSON.parse(readFileSync("fixtures/recorded.json", "utf8"));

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
  const tokens = stepNames.reduce((n, s) => n + self.state[s]!.run.inputTokens + self.state[s]!.run.outputTokens, 0);
  console.log(`${ok ? "ok   " : "CHECK"} ${key}: ${triage!.recommendation} (expected ${want.outcome}), guide check ${rules!.floor}, ${checker!.issues.length} open, ${quotes ? "all quotes found" : "a quote is missing"}, ${((Date.now() - started) / 1000).toFixed(0)} s, ${tokens} tokens`);
  if (mode === "live") {
    const { run: checkerRun, ...checkerOutput } = checker!;
    const { run: triageRun, ...triageOutput } = triage!;
    saved[key] = {
      reader: { output: { facts: reader!.facts.map(({ found: _, ...f }) => f) }, toolCalls: [] },
      checker: { output: checkerOutput, toolCalls: checkerRun.toolCalls },
      triage: { output: triageOutput, toolCalls: triageRun.toolCalls },
    };
  }
  return { key, name: identity(self).name + (key.endsWith("+reply") ? ", with reply" : ""), tests: want.tests, expected: want.outcome, got: triage!.recommendation, guide: rules!.floor, found, quotes: reader!.facts.length, ok };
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

const jobs = Object.entries(expected);
const results: Awaited<ReturnType<typeof check>>[] = [];
await Promise.all([0, 1, 2].map(async () => { for (let job = jobs.shift(); job; job = jobs.shift()) results.push(await patiently(job)); }));

if (mode === "live" && process.argv.includes("--save")) {
  writeFileSync("fixtures/recorded.json", JSON.stringify(saved, null, 1));
  console.log("\nSaved to fixtures/recorded.json.");
}
const order = Object.keys(expected);
results.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
writeFileSync("fixtures/checks.json", JSON.stringify({ at: new Date().toISOString(), mode, version, rows: results }, null, 1) + "\n");
const wrong = results.filter((r) => !r.ok).length;
console.log(wrong ? `\n${wrong} to look at.` : "\nAll samples came out as expected.");
process.exitCode = wrong ? 1 : 0;
