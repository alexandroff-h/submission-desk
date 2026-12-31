import type { Outcome } from "../config/guide";
import data from "../samples/data.json";
import type { Held } from "../lib/policy-system";
import type { Submission } from "../lib/types";

/** What each sample tests, what it should lead to, and the guidelines the guide check should name. */
export const expected: Record<string, { tests: string; outcome: Outcome; rules: string[]; /** When plain code alone would say something else. */ guide?: Outcome }> = {
  "kessler-machine-shop": { tests: "Complete, and says “no fireworks”", outcome: "quote", rules: [] },
  "ridgeway-foods": { tests: "Claims history only promised", outcome: "ask", rules: ["K1"] },
  "ridgeway-foods+reply": { tests: "The same file after the broker's reply", outcome: "quote", rules: [] },
  "lakefront-self-storage": { tests: "Claims history older than 90 days", outcome: "ask", rules: ["K1"] },
  "tolland-furniture": { tests: "Building value and sprinklers disagree", outcome: "ask", rules: ["K3", "R3"] },
  "sparrowhawk-displays": { tests: "Fireworks behind a vague note", outcome: "decline", rules: ["D1"] },
  "orrin-cold-storage-halden": { tests: "Same business from two brokers", outcome: "ask", rules: ["K4"] },
  "orrin-cold-storage-pike": { tests: "Same business from two brokers", outcome: "ask", rules: ["K4"] },
  "delmar-print-works": { tests: "Year built missing, above $10 million", outcome: "ask", rules: ["K2", "R1"] },
  "coral-bay-boat-works": { tests: "A state that isn't on the list", outcome: "decline", rules: ["D1"] },
  "copper-finch-distilling": { tests: "An industry nobody listed, and no red flag", outcome: "decline", rules: [], guide: "quote" },
  "benning-hotels": { tests: "Above $50 million", outcome: "refer", rules: ["R1", "R6"] },
};

/** The samples as they first land in the inbox. */
export const inbox = (): Held[] =>
  data.map(({ hoursAgo: _, ...s }) => ({ submission: { ...s, sample: true, received: "2026-12-31T06:00:00.000Z" } as Submission, state: { id: s.id, stage: "arrived", replies: [], corrections: [] } }));
