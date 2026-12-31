import { find } from "./facts";
import type { CheckedFact, Doc, FlagRead } from "./types";

/** One line that holds a red-flag word. doc is empty when a person typed it. */
export type Mention = { word: string; found: string; doc: string; line: string };

/** Every line where a red-flag word appears. Plain code finds the words, so an agent can't leave one out. */
export function mentionsOf(facts: CheckedFact[], docs: Doc[], words: string[]): Mention[] {
  const typed = find(facts, "operations").filter((f) => f.by);
  return words.flatMap((word) => {
    const like = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ +/g, "\\s+")}\\w*`, "gi");
    // The whole line, or both lines when a PDF breaks one between two words.
    const look = (doc: string, text: string) => {
      const lines = [...text.matchAll(like)].map((m) => {
        const [from, to] = [text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index + m[0].length)];
        const line = text.slice(from, to < 0 ? undefined : to).trim();
        return { word, found: m[0].toLowerCase().replace(/\s+/g, " "), doc, line: line.replace(/\s*\n\s*/g, " ") };
      });
      return lines.filter((l, i) => lines.findIndex((x) => x.line === l.line) === i);
    };
    const inDocs = docs.flatMap((d) => look(d.id, d.text));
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
  return about.find((f) => f.applies) ?? about[0];
}
