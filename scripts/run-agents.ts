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
const { agentMode, runStep } = await import("../lib/agents");
const { people } = await import("../config/client");
const { viewOf } = await import("../lib/case");
const { isSofter } = await import("../lib/rules");
const { stepNames } = await import("../lib/types");
const { version } = await import("../lib/version");
const { identity } = await import("../lib/policy-system");
const { expected, inbox } = await import("../test/samples");

const mode = agentMode();
console.log(mode === "live" ? "Live: calling the model.\n" : "Recorded: no API key found, so no model is called.\n");
const saved = JSON.parse(readFileSync("fixtures/recorded.json", "utf8"));

async function check([key, want]: [string, (typeof expected)[string]]) {
  const all = inbox();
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

const jobs = Object.entries(expected);
const results: Awaited<ReturnType<typeof check>>[] = [];
await Promise.all([0, 1, 2].map(async () => { for (let job = jobs.shift(); job; job = jobs.shift()) results.push(await check(job)); }));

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
