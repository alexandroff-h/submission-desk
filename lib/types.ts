import { z } from "zod";
import type { Role } from "../config/client";
import type { Outcome } from "../config/guide";
export type { Outcome };

/* ---------- documents ---------- */

export const docKinds = ["note", "application", "schedule", "claims", "reply", "other"] as const;
export type DocKind = (typeof docKinds)[number];
export const docLabel: Record<DocKind, string> = {
  note: "Covering note",
  application: "Application form",
  schedule: "Locations and values",
  claims: "Claims history",
  reply: "Broker's reply",
  other: "Other document",
};
/** One document as text. A spreadsheet row is one line, with cells split by " | ". */
export type Doc = { id: string; kind: DocKind; fileName: string; text: string; sha256: string; url?: string; /** The file as it came is in the store under this id, and url opens it. */ kept?: string; /** The model typed it out from a scan or a photo. */ scanned?: true; /** The line on which each page starts, when there are several. */ pages?: number[]; /** Pages that are pictures and that nobody read. */ unseen?: number[]; /** Why nobody could read it. Then the text is empty, and it's an open question. */ unread?: string; /** Since when the model has been typing it out. Until that's done, the text is empty. */ pending?: string };

export type Submission = {
  id: string;
  received: string;
  broker: { name: string; firm: string };
  subject: string;
  docs: Doc[];
  sample: boolean;
  /** Which saved answers belong to it, when its own id is a new one. */
  sampleKey?: string;
  /** A made-up answer the demo can play when the broker is asked. */
  sampleReply?: Doc;
};

/* ---------- facts ---------- */

export const fields = {
  insured_name: { label: "Insured", per: "submission", required: true },
  operations: { label: "What they do", per: "submission", required: true },
  start_date: { label: "Cover starts", per: "submission", required: true },
  building_value: { label: "Building value", per: "submission", required: false },
  total_value: { label: "Total insured value", per: "submission", required: true },
  revenue: { label: "Yearly revenue", per: "submission", required: true },
  liability_limit: { label: "Liability limit, per claim", per: "submission", required: true },
  claims_count: { label: "Claims in five years", per: "submission", required: true },
  claims_total: { label: "Claims paid", per: "submission", required: false },
  claims_issued: { label: "Claims history issued", per: "submission", required: true },
  address: { label: "Address", per: "location", required: true },
  year_built: { label: "Year built", per: "location", required: true },
  area_sqft: { label: "Floor area", per: "location", required: true },
  construction: { label: "Construction", per: "location", required: true },
  sprinklers: { label: "Sprinklers", per: "location", required: true },
  location_value: { label: "Insured value", per: "location", required: true },
} as const;
export type Field = keyof typeof fields;
export const fieldNames = Object.keys(fields) as [Field, ...Field[]];
export const submissionFields = fieldNames.filter((f) => fields[f].per === "submission");
export const locationFields = fieldNames.filter((f) => fields[f].per === "location");

export const Fact = z.object({
  field: z.enum(fieldNames),
  location: z.string().nullable().describe("The town, for a fact about one location. Null for a fact about the whole submission."),
  value: z.string().describe("The value as a person would read it, such as '34,000 sq ft' or 'No'."),
  normalized: z.string().describe("Digits only for years, areas, money and counts. 'yes', 'no' or 'unclear' for sprinklers. ISO date for dates. Otherwise the value in lower case."),
  doc: z.string().describe("The id of the document it came from."),
  quote: z.string().describe("The exact words in that document, copied character for character from one line. For a spreadsheet, the whole row."),
});
export type Fact = z.infer<typeof Fact>;
/** found: the code located the quote in the document, with the value in it. by: set when a person corrected the value. round: how many replies had come by then. */
export type CheckedFact = Fact & { found: boolean; by?: string; at?: string; /** Nothing else had changed since the agents ran, so undoing it brings back what they saw. */ clean?: true; round?: number; /** Set when plain code read it from a spreadsheet. */ code?: true };

export const ReaderOutput = z.object({ facts: z.array(Fact) });
export type ReaderOutput = z.infer<typeof ReaderOutput>;

export const Issue = z.object({
  kind: z.enum(["missing", "conflict", "duplicate", "unclear"]),
  fields: z.array(z.enum(fieldNames)),
  location: z.string().nullable(),
  title: z.string().describe("Under nine words."),
  detail: z.string().describe("One or two plain sentences: what was found, and why it matters to the decision."),
});
export type Issue = z.infer<typeof Issue> & { /** The file that nobody could read, when that is the question. */ file?: string; /** The red-flag words that could mean either, when that is the question: as the rules have them, and as our mail writes them. */ words?: string[]; names?: string[] };

export const CheckerOutput = z.object({
  issues: z.array(Issue),
  email: z.object({ subject: z.string(), body: z.string() }).nullable().describe("The mail to the broker. Null when there is nothing to ask."),
});
export type CheckerOutput = z.infer<typeof CheckerOutput>;

/** How the agent reads one red-flag word in its context. */
export const FlagRead = z.object({
  word: z.string().describe("The red-flag word, spelled as in the list."),
  applies: z.enum(["yes", "no", "unclear"]).describe("yes: the business has something to do with it. no: the documents only say there is none, or use the word for something else. unclear: the documents mention it, and don't say whether the business has anything to do with it."),
  why: z.string().describe("One short sentence that says what the documents say about it."),
});
export type FlagRead = z.infer<typeof FlagRead>;

export const TriageOutput = z.object({
  recommendation: z.enum(["quote", "refer", "ask", "decline"]),
  summary: z.string().describe("One sentence with the reason. Don't name the recommendation in it."),
  reasons: z.array(z.object({ guideline: z.string().describe("The guideline's id, such as K1."), text: z.string().describe("One sentence that ties the guideline to a fact of this submission.") })),
  next: z.string().describe("One sentence: what would change this recommendation, or what happens after it."),
  flags: z.array(FlagRead).describe("One entry for each red-flag word in the list. Empty when the list is empty."),
});
export type TriageOutput = z.infer<typeof TriageOutput>;

/* ---------- work ---------- */

export type StepName = "reader" | "checker" | "triage";
export const stepNames: StepName[] = ["reader", "checker", "triage"];
export type ToolCall = { name: string; input: unknown; result: string };
export type RunInfo = { mode: "live" | "recorded"; model: string; ms: number; inputTokens: number; outputTokens: number; toolCalls: ToolCall[]; at: string; version: string };

/** broker: the same reason in words for the broker, when it leads to a decline. on: the facts that an open question is about. flag: what a red flag is about. */
export type RuleHit = { id: string; outcome: Exclude<Outcome, "quote">; text: string; broker?: string; on?: { field: Field; location: string | null }[]; flag?: { kind: "word" | "state" | "building"; name: string; location: string | null }; /** The line with the red-flag word. */ line?: { doc: string; line: string } };
/** A red-flag word, how it was read, and every line that has it. */
export type WordRead = { /** As the rules have it, as the documents have it, and as our own mail writes it. */ rule: string; word: string; name: string; why: string; lines: { doc: string; line: string }[]; /** The person who said so, when it wasn't the agent. */ by?: string };
/** total: the value that the limits are checked against. The larger of the stated total and the sum of the locations. */
export type RuleCheck = { floor: Outcome; hits: RuleHit[]; total: number; /** Red-flag words that the agent read as not about this business. A person still sees each one. */ cleared: WordRead[]; /** Words that the agent read and couldn't place. The broker is asked. */ unclear: WordRead[]; /** The word behind the decline, when no agent has read it in its context. */ unread?: string; /** Files and pages that nobody could read. */ unopened: string[] };

export type Stage = "arrived" | "assistant" | "broker" | "underwriter" | "senior" | "chief" | "closed";
/** Who holds the file at each stage. */
export const holder: Record<Stage, Role | null> = { arrived: "assistant", assistant: "assistant", broker: "assistant", underwriter: "underwriter", senior: "senior", chief: "chief", closed: null };
/** The offer as the underwriter saved it. */
export type Quote = { premium: number; deductible: number | null; conditions: string[] };
export type FinalDecision = { decision: "quote" | "decline"; reason: string; by: string; /** What that person was then. They can leave the team later. */ role?: Role; at: string; quote?: Quote; message?: string; /** What the agents suggested at that moment, and how sure that was. */ suggested?: { outcome: Outcome; /** What it became after a person typed or settled something. */ now?: Outcome; sure: number }; /** The reason is the rule's own text, which the person confirmed without changing it. */ filledIn?: boolean };
/** An email that a person sent or that the broker wrote. The automatic replies are receipts. docs: the documents that hold it, so its text isn't kept twice. */
export type Kept = { at: string; from: "broker" | "desk"; by: string; subject?: string; body?: string; docs?: string[] };
/** What the policy system says about this file. */
export type PolicyEntry = { submissionNumber: string; status: "Draft" | "Quoted" | "Declined"; quoteNumber?: string; errors: string[] };

export type CaseState = {
  id: string;
  stage: Stage;
  replies: Doc[];
  corrections: CheckedFact[];
  reader?: { facts: CheckedFact[]; run: RunInfo };
  checker?: CheckerOutput & { run: RunInfo };
  /** seen: the red-flag lines the agent was shown. */
  triage?: TriageOutput & { run: RunInfo; seen?: string[] };
  /** Who has it now: the id of one person. Without it, it's with everyone who has the role. */
  assignee?: string;
  /** Set when a person changed something after the last run. */
  stale?: boolean;
  /** When something was taken back that the agents had seen or that left no other trace: a value, or the insured's choice of a broker. */
  reopened?: string;
  policy?: PolicyEntry;
  /** Set when a red flag sent the file straight to a decision. */
  flagged?: boolean;
  /** Two brokers sent this business, and the insured has named this one. No document settles that, so a person says it. */
  brokerNamed?: { by: string; at: string; /** The other brokers' submissions this settles. One that arrives later asks again. */ over: string[] };
  /** Questions that a person closed with a reason, because no value or document answers them. */
  settled?: { title: string; reason: string; by: string; at: string; /** The red-flag words this was about. */ words?: string[] }[];
  /** The unread documents among them, by id. Unlike the other answers, these still hold after a new reply. */
  waived?: string[];
  /** The broker asked for a second look at a decline. */
  dispute?: { text: string; at: string; earlier: FinalDecision };
  firstResponseAt?: string;
  receipts?: Receipt[];
  letters?: Kept[];
  /** When the newest reply came in. */
  repliedAt?: string;
  /** The mail to the broker, as a person approved it. auto: the first reply had asked for everything, so nobody had to write. */
  asked?: { subject: string; body: string; by: string; at: string; auto?: true };
  /** Why the file moved to the person who holds it now. */
  handover?: { reason: string; by: string; at: string; back: boolean; /** The broker asked for a person to check a question. */ check?: true };
  final?: FinalDecision;
};

/** An automatic reply. Plain code writes it from fixed sentences and it goes out without a person, so it never gives a decision. */
export type Receipt = {
  /** 0 for the submission, 1 for the broker's first reply, and so on. */
  round: number;
  at: string;
  /** From the mail's arrival to this reply. Not set when a saved answer stood in for the reading. */
  seconds?: number;
  subject: string;
  body: string;
  /** What it asks for. */
  on: { field: Field; location: string | null; kind: "missing" | "conflict" }[];
  files: string[];
  /** The red-flag words it asks about. */
  words?: string[];
  /** It only says that the files are in, because nobody had read them yet. */
  early?: true;
};

/** One line of the record. Each carries the hash of the line before it. */
export type RecordEvent = { seq: number; at: string; who: string; role: string; what: string; detail?: unknown; previousHash: string; hash: string };
