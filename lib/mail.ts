/**
 * The questions inside a message to the broker. The agents number them when
 * there are two or more. A person can edit the text freely, so each question is
 * looked up again every time, and one that can't be found is left alone.
 */
export type Mail = { body: string; /** The titles of the questions in it, in order. */ asks: string[]; /** The ones taken out, with their words. */ cut: Record<string, string> };

const split = (body: string) => body.split(/\n\n+/).filter((p) => p.trim());
const number = /^\d+\.\s+/;

/** Where a question stands in the message, or -1. */
export function placeIn(paragraphs: string[], asks: string[], title: string) {
  const n = asks.indexOf(title);
  if (n < 0) return -1;
  const at = paragraphs.findIndex((p) => p.startsWith(`${n + 1}.`));
  return at < 0 && asks.length === 1 ? paragraphs.findIndex((p) => p.includes("?")) : at;
}
export const isIn = (m: Mail, title: string) => placeIn(split(m.body), m.asks, title) >= 0;

/** Puts the numbers right after a question went or came. One question needs no number. */
function renumber(paragraphs: string[], where: Map<string, number>, asks: string[]) {
  return paragraphs.map((p, i) => {
    const title = [...where].find(([, at]) => at === i)?.[0];
    if (title === undefined) return p;
    return (asks.length > 1 ? `${asks.indexOf(title) + 1}. ` : "") + p.replace(number, "");
  });
}

export function takeOut(m: Mail, title: string): Mail {
  const paragraphs = split(m.body);
  const gone = placeIn(paragraphs, m.asks, title);
  if (gone < 0) return m;
  const asks = m.asks.filter((t) => t !== title);
  const where = new Map(asks.map((t) => [t, placeIn(paragraphs, m.asks, t)] as const).filter(([, at]) => at >= 0).map(([t, at]) => [t, at > gone ? at - 1 : at]));
  return { body: renumber(paragraphs.filter((_, i) => i !== gone), where, asks).join("\n\n"), asks, cut: { ...m.cut, [title]: paragraphs[gone].replace(number, "") } };
}

/** Adds a question: after the others, or in its old place among them. `order` is how the checker listed them. */
export function putIn(m: Mail, title: string, words: string, order: string[]): Mail {
  if (m.asks.includes(title)) return m;
  const paragraphs = split(m.body);
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length);
  const asks = [...m.asks.filter((t) => rank(t) <= rank(title)), title, ...m.asks.filter((t) => rank(t) > rank(title))];
  const old = new Map(m.asks.map((t) => [t, placeIn(paragraphs, m.asks, t)] as const).filter(([, at]) => at >= 0));
  const next = asks.slice(asks.indexOf(title) + 1).find((t) => old.has(t));
  const before = asks.slice(0, asks.indexOf(title)).findLast((t) => old.has(t));
  // With no other question to go by, it goes above the closing lines.
  const at = next !== undefined ? old.get(next)! : before !== undefined ? old.get(before)! + 1 : paragraphs.length > 1 ? paragraphs.length - 1 : paragraphs.length;
  const where = new Map([...old].map(([t, i]) => [t, i >= at ? i + 1 : i] as const));
  where.set(title, at);
  const { [title]: _, ...cut } = m.cut;
  return { body: renumber([...paragraphs.slice(0, at), words, ...paragraphs.slice(at)], where, asks).join("\n\n"), asks, cut };
}
