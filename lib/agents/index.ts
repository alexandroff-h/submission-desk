import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import recorded from "../../fixtures/recorded.json";
import type { Settings } from "../../config/guide";
import type { Look } from "../documents";
import { current } from "../facts";
import { keyOf, mentionsOf } from "../flags";
import { checkQuotes } from "../grounding";
import { readSchedule } from "../schedule";
import { versionOf } from "../version";
import { identity, searchSubmissions, type Held } from "../policy-system";
import { CheckerOutput, ReaderOutput, TriageOutput, type CaseState, type RunInfo, type StepName, type ToolCall } from "../types";
import { listed } from "../unread";
import { AgentError, callAgent } from "./call";
import { checkerPrompt, checkerSystem, guideText, readerPrompt, readerSystem, scanSystem, triagePrompt, triageSystem } from "./prompts";

export { AgentError };

/** Live needs a key. Without one, the samples replay saved answers, and the record of each file says so. */
export const agentMode = (): RunInfo["mode"] => (process.env.AGENT_MODE !== "recorded" && process.env.ANTHROPIC_API_KEY ? "live" : "recorded");
export const docsOf = ({ submission, state }: Held) => [...submission.docs, ...state.replies];

type Saved = Record<string, Record<StepName, { output: unknown; toolCalls: ToolCall[] }>>;

/** The saved answer of a sample. It names no version, because the agents didn't run. */
function replay<S extends z.ZodType>({ submission, state }: Held, step: StepName, schema: S): { output: z.infer<S>; run: RunInfo } {
  const sampleOnly = submission.sample && state.replies.every((r) => r.sha256 === submission.sampleReply?.sha256);
  const hit = sampleOnly ? (recorded as Saved)[(submission.sampleKey ?? submission.id) + (state.replies.length ? "+reply" : "")]?.[step] : undefined;
  if (!hit) throw new AgentError("The agents need an API key for this. Without one, only the samples work.");
  return { output: schema.parse(hit.output), run: { mode: "recorded", model: "", ms: 0, inputTokens: 0, outputTokens: 0, toolCalls: hit.toolCalls, at: new Date().toISOString(), version: "" } };
}

const Pages = z.object({ pages: z.array(z.string()).describe("The text of each page you were asked for, in order. An empty page is an empty string.") });
/** How long the model may take over one scan. */
export const SCAN_LIMIT = 150_000;
/** Types out a scan or a photo. Only the live model can, so without it there is nothing to call. */
export const lookWith = (allowed: () => Promise<boolean>): Look | undefined =>
  agentMode() === "recorded"
    ? undefined
    : async ({ data, type, pages }) => {
        if (!(await allowed())) throw new AgentError("The agents have reached their limit for today, so they can't read scans.", true);
        const source = { type: "base64" as const, data: Buffer.from(data).toString("base64") };
        const file = type === "application/pdf" ? { type: "document" as const, source: { ...source, media_type: type } } : { type: "image" as const, source: { ...source, media_type: type } };
        const { output } = await callAgent({ system: scanSystem, prompt: [file, { type: "text", text: type === "application/pdf" ? `Type out ${pages.length === 1 ? "page" : "pages"} ${listed(pages)}.` : "Type out this page." }], schema: Pages, version: "", longest: SCAN_LIMIT });
        if (output.pages.length !== pages.length) throw new AgentError("The scan came back with a different number of pages.");
        return output.pages;
      };

/** Search results in the words the checker agent sees. */
export const describeMatches = (found: Held[]) =>
  found.length
    ? found
        .map((h) => {
          const { name, addresses } = identity(h);
          const facts = h.submission.docs.filter((d) => d.kind === "schedule" || d.kind === "application").map((d) => d.text).join("\n");
          return `Match: ${name}, ${addresses.join("; ")}. Sent by ${h.submission.broker.firm}.\n${facts}`;
        })
        .join("\n\n")
    : "No other submission matches.";

/**
 * What the site uses. When the model can't be reached, or today's limit is
 * used up, a sample gets its saved answer, so the demo keeps working.
 * The answer is marked as saved on the screen and in the record. Anything else
 * gets the real reason.
 */
export async function runStepOrSaved(step: StepName, self: Held, all: Held[], settings: Settings, allowed: () => Promise<boolean>, longest?: number): Promise<CaseState> {
  if (agentMode() === "recorded") return runStep(step, self, all, settings);
  let why: AgentError;
  try {
    if (await allowed()) return await runStep(step, self, all, settings, "live", longest);
    why = new AgentError("The agents have reached their limit for today. It starts again at midnight UTC.", true);
  } catch (e) {
    if (!(e instanceof AgentError) || !e.outage) throw e;
    why = e;
  }
  try {
    return await runStep(step, self, all, settings, "recorded");
  } catch {
    throw why;
  }
}

/** Runs one agent and returns the case with its result. Later results are cleared, because they rest on it. */
export async function runStep(step: StepName, self: Held, all: Held[], settings: Settings, mode = agentMode(), longest?: number): Promise<CaseState> {
  const { submission: sub, state } = self;
  const live = mode === "live";
  // A file that nobody could read has no words. The desk asks for it, so the agents don't have to.
  const docs = docsOf(self).filter((d) => !d.unread && !d.pending);
  const version = versionOf(settings);
  const log: ToolCall[] = [];
  const note = (name: string, input: unknown, result: string) => (log.push({ name, input, result }), result);

  if (step === "reader") {
    // Spreadsheets with known columns need no model. The agent reads the rest.
    const sheets = docs.map((d) => ({ id: d.id, facts: readSchedule(d) })).filter((d) => d.facts.length > 0);
    const byCode = sheets.map((d) => d.id);
    const r = live ? await callAgent({ system: readerSystem, prompt: readerPrompt(sub, docs, byCode), schema: ReaderOutput, version, longest }) : replay(self, step, ReaderOutput);
    const facts = [...checkQuotes(r.output.facts.filter((f) => !byCode.includes(f.doc)), docs), ...sheets.flatMap((d) => d.facts)];
    return { ...state, reader: { facts, run: r.run }, checker: undefined, triage: undefined };
  }
  if (!state.reader) throw new AgentError("Run the reader first.");
  const facts = current(state.reader.facts, state.corrections);

  if (step === "checker") {
    const search = betaZodTool({
      name: "search_submissions",
      description: "Searches the submissions Tarnfield already holds, by business name and one address. Returns matches with the broker that sent each one. Spelling variants are handled.",
      inputSchema: z.object({ name: z.string(), address: z.string() }),
      run: async (input) => note("search_submissions", input, describeMatches(searchSubmissions(all, input, sub.id))),
    });
    const r = live ? await callAgent({ system: checkerSystem(settings), prompt: checkerPrompt(sub, docs, facts), schema: CheckerOutput, tools: [search], toolLog: log, version, longest }) : replay(self, step, CheckerOutput);
    return { ...state, checker: { ...r.output, run: r.run }, triage: undefined };
  }

  if (!state.checker) throw new AgentError("Run the checker first.");
  const read = betaZodTool({
    name: "read_appetite_guide",
    description: "Returns Tarnfield's appetite guide: one group of guidelines, or all of them.",
    inputSchema: z.object({ group: z.enum(["all", "appetite", "value", "buildings", "claims", "liability", "documents"]) }),
    run: async (input) => note("read_appetite_guide", input, guideText(settings, input.group)),
  });
  const mentions = mentionsOf(facts, docs, settings.redFlags);
  const r = live ? await callAgent({ system: triageSystem, prompt: triagePrompt(sub, docs, facts, state.checker, mentions), schema: TriageOutput, tools: [read], toolLog: log, version, longest }) : replay(self, step, TriageOutput);
  // A saved answer never saw what a person typed, so those lines still count.
  return { ...state, triage: { ...r.output, run: r.run, seen: (r.run.mode === "live" ? mentions : mentions.filter((m) => m.doc)).map(keyOf) }, stale: r.run.mode === "recorded" && state.corrections.length > 0, stage: state.stage === "arrived" || state.stage === "broker" ? "assistant" : state.stage };
}
