/**
 * The questions inside a message to the broker. A person can edit the text
 * freely, so each question is looked up by its own words every time. One that
 * was reworded or moved into another paragraph isn't found, and is left alone.
 */
export type Mail = {
  body: string;
  /** The titles of the questions it was written for, in order. */
  asks: string[];
  /** The words of each question that this code can find again, without the number. */
  words: Record<string, string>;
  /** The ones taken out, with their words. */
  cut: Record<string, string>;
};

const split = (body: string) => body.split(/\n\n+/).filter((p) => p.trim());
const number = /^\s*\d+\.\s+/;
const bare = (p: string) => p.replace(number, "").trim();

/** The agents' draft. They number the questions in the order they list them. When the count doesn't match, nobody can tell which is which, so none is marked. */
export function startMail(body: string, titles: string[]): Mail {
  const paragraphs = split(body);
  const numbered = paragraphs.filter((p) => number.test(p));
  const found = numbered.length ? numbered : paragraphs.filter((p) => p.includes("?"));
  const words = found.length === titles.length ? Object.fromEntries(titles.map((t, i) => [t, bare(found[i])])) : {};
  return { body, asks: titles, words, cut: {} };
}

/** Where a question stands in the message, or -1. */
export function placeIn(paragraphs: string[], words: Mail["words"], title: string) {
  return title in words ? paragraphs.findIndex((p) => bare(p) === words[title]) : -1;
}
export const isIn = (m: Mail, title: string) => placeIn(split(m.body), m.words, title) >= 0;

/** Puts the numbers right after a question went or came. One question needs no number. */
function renumber(paragraphs: string[], words: Mail["words"]) {
  const known = new Set(Object.values(words));
  const asks = paragraphs.map((p) => number.test(p) || known.has(bare(p)));
  const many = asks.filter(Boolean).length > 1;
  let n = 0;
  return paragraphs.map((p, i) => (asks[i] ? (many ? `${++n}. ` : "") + bare(p) : p)).join("\n\n");
}
const without = <T,>(r: Record<string, T>, key: string) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== key));

export function takeOut(m: Mail, title: string): Mail {
  const paragraphs = split(m.body);
  const gone = placeIn(paragraphs, m.words, title);
  if (gone < 0) return m;
  const words = without(m.words, title);
  return { body: renumber(paragraphs.filter((_, i) => i !== gone), words), asks: m.asks.filter((t) => t !== title), words, cut: { ...m.cut, [title]: m.words[title] } };
}

/** The person says that the message doesn't ask this any more. */
export const forget = (m: Mail, title: string): Mail => ({ ...m, asks: m.asks.filter((t) => t !== title), words: without(m.words, title) });

/** Adds a question: after the others, or in its old place among them. `order` is how the checker listed them. */
export function putIn(m: Mail, title: string, text: string, order: string[]): Mail {
  if (m.asks.includes(title)) return m;
  const paragraphs = split(m.body);
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length);
  const asks = [...m.asks.filter((t) => rank(t) <= rank(title)), title, ...m.asks.filter((t) => rank(t) > rank(title))];
  const place = (t: string) => placeIn(paragraphs, m.words, t);
  const next = asks.slice(asks.indexOf(title) + 1).map(place).find((i) => i >= 0);
  const before = asks.slice(0, asks.indexOf(title)).map(place).findLast((i) => i >= 0) ?? paragraphs.findLastIndex((p) => number.test(p));
  // With no other question to go by, it goes above the closing lines.
  const at = next ?? (before >= 0 ? before + 1 : Math.max(paragraphs.length - 1, Math.min(paragraphs.length, 1)));
  const words = { ...m.words, [title]: bare(text) };
  return { body: renumber([...paragraphs.slice(0, at), bare(text), ...paragraphs.slice(at)], words), asks, words, cut: without(m.cut, title) };
}
