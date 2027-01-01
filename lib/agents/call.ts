import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";
import type { z } from "zod";
import { MODEL } from "../model";
import type { RunInfo, ToolCall } from "../types";

export { MODEL };

/** An error whose message is safe and useful to show on screen. */
export class AgentError extends Error {
  override name = "AgentError";
  /** outage: the model can't be reached or paid for now, so nothing is wrong with the submission. */
  constructor(message: string, readonly outage = false) {
    super(message);
  }
}
/** An answer that broke off or didn't fit its form. A second try usually works. */
class BadAnswer extends AgentError {}

let shared: Anthropic | undefined;
/** One agent, with its tools and a second try, has to fit in the 300 seconds of the route that runs it. A long schedule can take minutes. */
const LONGEST = 270_000;
const api = () => (shared ??= new Anthropic({ timeout: LONGEST + 10_000, maxRetries: 2 }));

/**
 * Runs one agent: the model calls the tools it wants, reads their results and
 * goes on until it returns an answer in the given shape.
 */
export async function callAgent<S extends z.ZodType>(opts: Options<S>): Promise<{ output: z.infer<S>; run: RunInfo }> {
  const limit = AbortSignal.timeout(Math.min(LONGEST, opts.longest ?? LONGEST));
  try {
    return await once(opts, limit);
  } catch (e) {
    if (!(e instanceof BadAnswer)) throw e;
    opts.toolLog?.splice(0);
    return once(opts, limit);
  }
}

type Options<S extends z.ZodType> = {
  system: string;
  prompt: string | Anthropic.Beta.Messages.BetaContentBlockParam[];
  schema: S;
  tools?: BetaRunnableTool<any>[];
  toolLog?: ToolCall[];
  version: string;
  /** Milliseconds it may take, when something else needs part of the time. */
  longest?: number;
};
async function once<S extends z.ZodType>(opts: Options<S>, limit: AbortSignal): Promise<{ output: z.infer<S>; run: RunInfo }> {
  const started = Date.now();
  let inputTokens = 0;
  let outputTokens = 0;
  try {
    const runner = api().beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 32_000,
      max_iterations: 8,
      thread: false, // so that the fallback below can work
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: betaZodOutputFormat(opts.schema) },
      // When a safety check declines a file, another model tries it. Haiku has no such spare.
      ...(!MODEL.includes("haiku") && { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const }),
      system: opts.system,
      tools: opts.tools ?? [],
      messages: [{ role: "user", content: opts.prompt }],
    }, { signal: limit });

    let last: Anthropic.Beta.Messages.BetaMessage | undefined;
    for await (const message of runner) {
      last = message;
      inputTokens += message.usage.input_tokens;
      outputTokens += message.usage.output_tokens;
    }
    if (!last) throw new BadAnswer("The agent returned nothing. Run it again.");
    if (last.stop_reason === "refusal") throw new AgentError("The model declined to work on this submission.");
    if (last.stop_reason !== "end_turn") throw new BadAnswer("The agent stopped before it finished. Run it again.");

    const text = last.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new BadAnswer("The agent's answer couldn't be read. Run it again.");
    }
    const parsed = opts.schema.safeParse(json);
    if (!parsed.success) throw new BadAnswer("The agent's answer was incomplete. Run it again.");

    return {
      output: parsed.data,
      run: { mode: "live", model: last.model, ms: Date.now() - started, inputTokens, outputTokens, toolCalls: opts.toolLog ?? [], at: new Date().toISOString(), version: opts.version },
    };
  } catch (e) {
    if (e instanceof AgentError) throw e;
    if (limit.aborted || e instanceof Anthropic.APIConnectionTimeoutError) throw new AgentError("The agent took too long, so it was stopped. Run it again, or send fewer pages at a time.", true);
    if (e instanceof Anthropic.AuthenticationError) throw new AgentError("The API key was refused. Check ANTHROPIC_API_KEY on the server.", true);
    // A limit set in the Console comes as a 400, the monthly cap as a 429. Waiting a minute helps with neither.
    if (e instanceof Anthropic.APIError && /API usage limits|enforced_spend_limit_reached/i.test(`${e.message} ${JSON.stringify(e.error)}`)) throw new AgentError("The API account has reached its spend limit. Raise it in the Claude Console, or wait until it resets.", true);
    if (e instanceof Anthropic.APIError && (e.status === 402 || /credit balance|billing/i.test(e.message))) throw new AgentError("The API account is out of credit. Add some in the Claude Console.", true);
    if (e instanceof Anthropic.RateLimitError) throw new AgentError("The model is busy right now. Wait a minute, then run it again.", true);
    if (e instanceof Anthropic.APIConnectionError) throw new AgentError("Couldn't reach the model. Check the connection, then run it again.", true);
    if (e instanceof Anthropic.APIError) {
      console.error("agent call failed", e.status, e.message);
      throw new AgentError("The model returned an error. Run it again.", true);
    }
    if (e instanceof Anthropic.AnthropicError && /JSON|parse|structured output/i.test(e.message)) throw new BadAnswer("The agent's answer couldn't be read. Run it again.");
    console.error("agent call failed", e);
    throw new AgentError("Something went wrong while the agent was working. Run it again.");
  }
}
