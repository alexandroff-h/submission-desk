import { find } from "./facts";
import type { CheckedFact, Doc, FlagRead } from "./types";

/** One line that holds a red-flag word. doc is empty when a person typed it. */
export type Mention = { word: string; found: string; doc: string; line: string };

/** A line in pieces: its cells, and each tick box with its own words. */
const partsOf = (line = "") => line.split(" | ").flatMap((c) => c.split(/(?=\[[x ]\])/i)).map((c) => c.trim());
const saysYes = (part: string) => /^(?:a(?:nswer)?: *)?(?:\[x\] *)?(?:y|yes)\b/i.test(part) || /^\[x\]$/i.test(part);
const startsAnswer = (part = "") => /^(?:a(?:nswer)?: *)?(?:\[[x ]\]|(?:y|yes|n|no)\b)/i.test(part);

/**
 * Standard forms print questions such as "Any exposure to flammables,
 * explosives, chemicals?" for everyone. The question is the form's own words,
 * so it counts only when someone answered it with more than a no. Someone's own
 * question in an email or a letter always counts.
 */
function isPrinted(doc: Doc, lines: string[], i: number, word: RegExp) {
  if (doc.fileName === "Email" || doc.kind === "note") return false;
  const parts = partsOf(lines[i]);
  const at = parts.findIndex((p) => word.test(p));
  if (at < 0 || /^\[x\]/i.test(parts[at]) || !/\?(?:\s*\([^)]*\))?$/.test(parts[at]) || parts.some((p, n) => n !== at && word.test(p))) return false;
  const next = partsOf(lines.slice(i + 1).find((l) => l.trim()));
  const answered = startsAnswer(next[0]);
  // Without one of these it can just as well be a sentence in a letter.
  if (!/\bACORD \d{2,3}\b/i.test(doc.text) && !(doc.kind === "application" && (parts.length > 1 || answered || /^\d{1,2}[a-z]?\. /.test(parts[at])))) return false;
  const nothing = (p: string) => /^(?:|\[empty\]|\[ \].*|(?:\[x\] *)?(?:n|no|n\/a|none)\.?|\d{1,2}[a-z]?\.)$/i.test(p);
  if (!parts.every((p, n) => n === at || nothing(p))) return false;
  // The answer can stand on the line below, or a little higher than the question.
  return answered ? !next.some(saysYes) : !/^(?:\[x\] *)?(?:y|yes)$|^\[x\]$/i.test(lines[i - 1]?.trim() ?? "");
}

/** Every line where a red-flag word appears. Plain code finds the words, so an agent can't leave one out. */
export function mentionsOf(facts: CheckedFact[], docs: Doc[], words: string[]): Mention[] {
  const typed = find(facts, "operations").filter((f) => f.by);
  return words.flatMap((word) => {
    const like = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ +/g, "\\s+")}\\w*`, "gi");
    // The whole line, or both lines when a PDF breaks one between two words.
    const look = (doc: string, text: string, whole?: Doc) => {
      const rows = whole ? text.split("\n") : [];
      const lines = [...text.matchAll(like)].filter((m) => !whole || !isPrinted(whole, rows, text.slice(0, m.index).split("\n").length - 1, new RegExp(like.source, "i"))).map((m) => {
        const [from, to] = [text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index + m[0].length)];
        const line = text.slice(from, to < 0 ? undefined : to).trim();
        return { word, found: m[0].toLowerCase().replace(/\s+/g, " "), doc, line: line.replace(/\s*\n\s*/g, " ") };
      });
      return lines.filter((l, i) => lines.findIndex((x) => x.line === l.line) === i);
    };
    const inDocs = docs.flatMap((d) => look(d.id, d.text, d));
    // The reader's own words count too when the documents don't have the word.
    const said = inDocs.length ? typed : find(facts, "operations");
    return [...inDocs, ...said.flatMap((f) => look(f.by ? "" : f.doc, f.value))];
  });
}

/** What the agent was shown, so an answer never covers a line that came later. */
export const keyOf = (m: Mention) => `${m.word}/${m.doc}/${m.line}`;

/** The agent's reading of a word, when it covers every line where the word is now. Without one, the word counts. */
export function readingOf(word: string, mentions: Mention[], read: { flags?: FlagRead[]; seen?: string[] } | undefined, words: string[] = [word]): FlagRead | undefined {
  const plain = (s: string) => s.toLowerCase().replace(/[“”"']/g, "").replace(/\s+/g, " ").trim();
  // The agent may write the word as the rule has it, or as the document does.
  // With both “fire” and “firework” on the list, “fireworks” answers only for the longer one.
  const own = mentions.map((m) => m.found).filter((f) => !words.some((w) => w.length > word.length && f.startsWith(w)));
  const names = new Set([word, ...own].map(plain));
  const about = (read?.flags ?? []).filter((f) => names.has(plain(f.word)));
  if (!about.length || !mentions.every((m) => read!.seen?.includes(keyOf(m)))) return undefined;
  const says = (v: string) => about.find((f) => String(f.applies) === v);
  // An answer that was saved before "unclear" existed is true or false.
  const found = says("yes") ?? says("true") ?? says("unclear") ?? about[0];
  return { ...found, applies: { true: "yes", false: "no" }[String(found.applies)] as FlagRead["applies"] ?? found.applies };
}
