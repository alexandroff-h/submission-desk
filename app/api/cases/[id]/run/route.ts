import { NextResponse } from "next/server";
import { z } from "zod";
import { docsOf, runStepOrSaved } from "@/lib/agents";
import type { Person } from "@/config/client";
import { ActionError, handOn } from "@/lib/actions";
import { inRecord } from "@/lib/advice";
import { loadCase, viewOf } from "@/lib/case";
import { closeIfAsked, withFirstReply, withTheRest } from "@/lib/first-reply";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { addEvent, changeCase, claimRun, endRun, getSettings, getState, handOut, loadAll, saveState, stepAllowed } from "@/lib/store";
import { stepNames, type CaseState, type StepName } from "@/lib/types";
import type { Held } from "@/lib/policy-system";
import { docRows } from "@/lib/unread";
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
    const ends = Date.now() + 285_000;
    const [ws, id, person] = await Promise.all([workspace(), ctx.params.then((p) => p.id), currentPerson()]);
    // The same file can be open twice, or be part of the panel's "Read all". The second request waits and takes the first one's answer.
    let waited = false;
    for (const end = Date.now() + 280_000; !(await claimRun(ws, id)); await pause(700)) {
      waited = true;
      if (Date.now() > end) return fail("The agents are still busy with this file. Try again in a moment.", 409);
    }
    try {
      return await run(ws, id, person, step, Boolean(again) && !waited, ends);
    } finally {
      await endRun(ws, id);
    }
  });

/** The first reply so far, for a screen that waits for a long read. */
export const GET = (_: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => NextResponse.json({ receipts: (await getState(await workspace(), (await ctx.params).id)).receipts ?? [] }));

const fail404 = (): never => { throw new ActionError("This submission doesn't exist any more."); };

async function run(ws: string, id: string, person: Person, step: StepName, again: boolean, ends: number) {
  const { all, self, settings, team } = await loadCase(ws, id);
  if (!self) return fail("This submission doesn't exist any more.", 404);
  if (self.state[step] && !again) return NextResponse.json(viewOf(self, all, person, settings, team));
  if (self.state.stage === "closed" || self.state.stage === "broker") return fail("There is nothing to read on this submission now.");

  // A scan can still be with the model. The reader waits for it, and then gets the time that is left.
  const work = async (): Promise<Held> => {
    let ready = self;
    while (docsOf(ready).some((d) => d.pending)) {
      await pause(1500);
      ready = (await loadCase(ws, id)).self ?? fail404();
    }
    return { submission: ready.submission, state: await runStepOrSaved(step, ready, all, settings, stepAllowed, Math.max(30_000, ends - Date.now())) };
  };
  const { submission, state: ran } = step === "reader" ? await withFirstReply(ws, self, all, settings, work) : await work();
  const next = await changeCase(ws, id, async () => {
    const latest = await getState(ws, id);
    if (inputs(latest) !== inputs(self.state)) return undefined;
    // The first reply can have gone out while the agent was reading, and a colleague can have taken the file over.
    const done: CaseState = { ...ran, assignee: latest.assignee, receipts: latest.receipts, firstResponseAt: latest.firstResponseAt };
    await saveState(ws, done);
    return done;
  });
  if (!next) return fail("Someone changed this file while the agents worked. Run them again.", 409);
  const after = { submission, state: next };
  // The record keeps how sure the suggestion was at the moment it was made.
  const sure = step === "triage" ? viewOf(after, all.map((h) => (h === self ? after : h)), person, settings, team).confidence : undefined;
  const result = next[step]!;
  const { run, ...output } = result;
  await addEvent(ws, self.submission, {
    who: run.mode === "live" ? run.model : "Saved agent answer",
    role: "agent",
    what: did[step],
    detail: { ...output, ...(step === "reader" && { documents: docRows(docsOf(after)) }), ...(sure && { confidence: inRecord(sure) }), tools: run.toolCalls.map((t) => ({ name: t.name, input: t.input })), version: run.version, seconds: Math.round(run.ms / 1000), tokens: { input: run.inputTokens, output: run.outputTokens } },
  });
  // A rule may have changed while the agents worked. The file goes where the rules in force now send it.
  const { settings: now, team: here } = await getSettings(ws);
  if (step !== "triage") return NextResponse.json(viewOf(after, all.map((h) => (h === self ? after : h)), person, now, here));
  let done = after;
  done = { ...after, state: await withTheRest(ws, done, all, now) };
  done = { ...after, state: await closeIfAsked(ws, done, all, now, here) };
  // Someone who runs the agents again on a file is working on it, so it stays with them.
  // Waiting for a turn takes a moment, so this asks again who is here.
  const last = await handOut(ws, async () => {
    const [fresh, latest] = await Promise.all([loadAll(ws), getSettings(ws)]);
    done = { ...after, state: await handOn(ws, done, fresh, latest.settings, latest.team, { known: versionOf(latest.settings) === versionOf(settings), hold: again }) };
    return { fresh, ...latest };
  });
  return NextResponse.json(viewOf(done, last.fresh.map((h) => (h.submission.id === id ? done : h)), person, last.settings, last.team));
}
