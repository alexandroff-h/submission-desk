import { NextResponse } from "next/server";
import { z } from "zod";
import { runStepOrSaved } from "@/lib/agents";
import type { Person } from "@/config/client";
import { routeFlagged, routeNewFlag } from "@/lib/actions";
import { loadCase, viewOf } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { addEvent, claimRun, endRun, getSettings, getState, saveState, stepAllowed } from "@/lib/store";
import { stepNames, type CaseState, type StepName } from "@/lib/types";
import { versionOf } from "@/lib/version";
import { workspace } from "@/lib/workspace";

export const maxDuration = 300;
/** again: run it even though it has an answer, because something changed since. */
const Input = z.object({ step: z.enum(stepNames), again: z.boolean().optional() });
const did = { reader: "Read the documents", checker: "Checked for gaps, conflicts and other brokers", triage: "Compared the file with the rules" };
const inputs = (s: CaseState) => JSON.stringify([s.stage, s.corrections, s.replies.map((r) => r.sha256), s.brokerNamed, s.settled, stepNames.map((n) => s[n]?.run.at)]);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const POST = (request: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const input = Input.safeParse(await request.json().catch(() => null));
    if (!input.success) return fail("Unknown step.");
    const { step, again } = input.data;
    const [ws, id, person] = await Promise.all([workspace(), ctx.params.then((p) => p.id), currentPerson()]);
    // The same file can be open twice, or be part of "Prepare all". The second request waits and takes the first one's answer.
    let waited = false;
    for (const end = Date.now() + 280_000; !(await claimRun(ws, id)); await pause(700)) {
      waited = true;
      if (Date.now() > end) return fail("The agents are still busy with this file. Try again in a moment.", 409);
    }
    try {
      return await run(ws, id, person, step, Boolean(again) && !waited);
    } finally {
      await endRun(ws, id);
    }
  });

async function run(ws: string, id: string, person: Person, step: StepName, again: boolean) {
  const { all, self, settings } = await loadCase(ws, id);
  if (!self) return fail("This submission doesn't exist any more.", 404);
  if (self.state[step] && !again) return NextResponse.json(viewOf(self, all, person, settings));
  if (self.state.stage === "closed" || self.state.stage === "broker") return fail("There is nothing to prepare on this submission now.");

  const next = await runStepOrSaved(step, self, all, settings, stepAllowed);
  if (inputs(await getState(ws, self.submission.id)) !== inputs(self.state)) return fail("Someone changed this file while the agents worked. Run them again.", 409);
  await saveState(ws, next);
  const after = { submission: self.submission, state: next };
  // The record keeps how sure the suggestion was at the moment it was made.
  const sure = step === "triage" ? viewOf(after, all.map((h) => (h === self ? after : h)), person, settings).confidence : undefined;
  const result = next[step]!;
  const { run, ...output } = result;
  await addEvent(ws, self.submission, {
    who: run.mode === "live" ? run.model : "Saved agent answer",
    role: "agent",
    what: did[step],
    detail: { ...output, ...(sure && { confidence: sure }), tools: run.toolCalls.map((t) => ({ name: t.name, input: t.input })), version: run.version, seconds: Math.round(run.ms / 1000), tokens: { input: run.inputTokens, output: run.outputTokens } },
  });
  // A rule may have changed while the agents worked. The file goes where the rules in force now send it.
  const now = (await getSettings(ws)).settings;
  const route = versionOf(now) === versionOf(settings) ? routeFlagged : routeNewFlag;
  const self2 = step === "triage" ? { ...after, state: await route(ws, after, all, now) } : after;
  return NextResponse.json(viewOf(self2, all.map((h) => (h === self ? self2 : h)), person, now));
}
