import { getDocumentProxy, getResolvedPDFJS } from "unpdf";

/**
 * The text of a PDF as lines that keep an answer with its own label. Brokers'
 * application forms are often filled in on a computer, and then the answers sit
 * in boxes that aren't part of the page's text.
 */

/** An error whose message is meant for the person on screen. */
export class DocumentError extends Error {}

/** own: a label with its answer, which gets a line of its own. cell: a box, which never runs into its neighbours. */
type Piece = { x: number; end: number; y: number; h: number; text: string; own?: true; cell?: true };
/** A box on the page: left, bottom, right, top. on: a tick box, and whether it's ticked. */
type Box = { l: number; b: number; r: number; t: number; value: string; tall?: boolean; on?: boolean; /** Words that were typed into a box, on a form that lost its boxes. Tells whether a label stands in the same cell of the form. */ sees?: (label: Piece) => boolean };
type Note = { subtype?: string; fieldType?: string; fieldValue?: unknown; rect: number[]; annotationFlags?: number; checkBox?: boolean; radioButton?: boolean; exportValue?: string; buttonValue?: string; multiLine?: boolean; textContent?: string[]; options?: { exportValue: string; displayValue: string }[] };

export const EMPTY = "[empty]";
const MOST_PAGES = 60;
const MOST_BOXES = 5_000;
const MOST_PIECES = 20_000;
/** Boxes at one height. Real forms have a few dozen at most. */
const MOST_BESIDE = 300;
const isLabel = (t: string) => /\p{L}{2}/u.test(t) && t.length < 90;

/** Finds what stands at a height without looking at the whole page each time. */
function byHeight<T>(all: T[], low: (x: T) => number, high: (x: T) => number) {
  const rows = new Map<number, T[]>();
  const row = (y: number) => Math.floor(y / 12);
  for (const x of all) for (let i = row(low(x)); i <= row(high(x)); i++) rows.set(i, [...(rows.get(i) ?? []), x]);
  return (from: number, to: number) => {
    const found = new Set<T>();
    for (let i = row(from); i <= row(to); i++) for (const x of rows.get(i) ?? []) if (high(x) >= from && low(x) <= to) found.add(x);
    return [...found];
  };
}
const textAt = (pieces: Piece[]) => byHeight(pieces, (p) => p.y, (p) => p.y);
const boxesAt = (boxes: Box[]) => byHeight(boxes, (b) => b.b, (b) => b.t);
const closest = <T>(xs: T[], far: (x: T) => number) => xs.reduce<T | undefined>((best, x) => (best === undefined || far(x) < far(best) ? x : best), undefined);

/** A PDF can store one line in several parts. Parts that touch are put together, unless a new box starts there. space: how wide a space between two words can be, next to the height of the letters. */
function joined(pieces: (Piece & { raw: string })[], boxes: Box[], space = 0.5, parted = (_from: number, _to: number, _y: number) => false): Piece[] {
  const near = boxesAt(boxes);
  const out: (Piece & { raw: string })[] = [];
  for (const p of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = out.at(-1);
    const gap = last ? p.x - last.end : 0;
    const starts = () => near(p.y - 30, p.y + 4).some((b) => Math.abs(p.x - b.l) < 7 && last!.x < b.l - 7);
    if (last && Math.abs(last.y - p.y) < 1 && gap > -2 && gap < Math.max(3, p.h * space) && !starts() && !parted(last.end, p.x, p.y)) {
      const split = gap > p.h * 0.1 || /\s$/.test(last.raw) || /^\s/.test(p.raw);
      out[out.length - 1] = { ...last, end: p.end, text: last.text + (split ? " " : "") + p.text, raw: p.raw };
    } else out.push(p);
  }
  return out;
}

/** Puts "[x]" or "[ ]" in front of what each tick box stands for, wherever the form prints that: after it, before it, or at the top of its column. */
function ticked(text: Piece[], ticks: Box[], boxes: Box[]): Piece[] {
  const [texts, marks] = [textAt(text), boxesAt([...ticks, ...boxes])];
  const NEAR = 16;
  const between = (y: number, from: number, to: number) => marks(y - 1, y + 4).some((m) => m.l >= from - 2 && m.r <= to + 2);
  const sides = new Map(ticks.map((t) => {
    const line = texts(t.b - 4, t.t);
    const right = closest(line.filter((p) => p.x >= t.r - 2 && p.x - t.r <= NEAR && !between(p.y, t.r, p.x)), (p) => p.x);
    const left = closest(line.filter((p) => p.end <= t.l + 2 && t.l - p.end <= NEAR && !between(p.y, p.end, t.l)), (p) => -p.end);
    return [t, { left, right }] as const;
  }));
  const headings = text.filter((p) => /^(yes|no|y|n|n\/a)$/i.test(p.text) && ![...sides.values()].some((s) => s.left === p || s.right === p));
  const atTick = boxesAt(ticks);
  const out = [...text];
  for (const t of ticks) {
    // All ticks on a line have their words on the same side. The ones at the ends show which.
    const vote = atTick(t.b - 3, t.b + 3).filter((o) => Math.abs(o.b - t.b) <= 3).reduce((n, o) => {
      const { left, right } = sides.get(o)!;
      if (!left || !right) return n + (right ? 2 : left ? -2 : 0);
      const more = o.l - left.end - (right.x - o.r);
      return n + (more > 1 ? 1 : more < -1 ? -1 : 0);
    }, 0);
    const { left, right } = sides.get(t)!;
    const label = vote < 0 ? left : right;
    const mark = t.on ? "[x]" : "[ ]";
    if (label) {
      // "Sprinklered? Yes" before a box: only the last word is about the box.
      const [, question, word] = (vote < 0 && label.text.match(/^(.*\S)\s+(yes|no|y|n)$/i)) || [];
      if (question) {
        const cut = label.end - ((label.end - label.x) * word.length) / label.text.length;
        out.push({ ...label, x: cut, text: `${mark} ${word}`, cell: true });
        label.text = question;
        label.end = cut - 2;
      } else label.text = `${mark} ${label.text}`;
      continue;
    }
    const heading = closest(headings.filter((h) => h.y > t.t - 2 && Math.abs((h.x + h.end) / 2 - (t.l + t.r) / 2) <= 14), (h) => h.y);
    const beside = closest(texts(t.b - 4, t.t).filter((p) => p.end <= t.l), (p) => -p.end);
    out.push({ x: t.l, end: t.r, y: beside?.y ?? t.b + 2, h: 9, text: heading ? `${mark} ${heading.text}` : mark, cell: true });
  }
  return out;
}

/** Each box with the label that belongs to it: inside it at the top, before it, or just above it. */
function filledIn(text: Piece[], boxes: Box[], ticks: Box[]): Piece[] {
  const [texts, marks] = [textAt(text), boxesAt([...boxes, ...ticks])];
  const on = (m: Box, p: Piece) => p.y >= m.b - 3 && p.y < m.t;
  const inside = (b: Box) => {
    const here = texts(b.b + (b.t - b.b) * 0.45, b.t - 0.1).filter((p) => p.x >= b.l - 3 && p.x < b.r - 2);
    const top = Math.max(...here.map((p) => p.y));
    const line = here.filter((p) => top - p.y <= 3).sort((p, q) => p.x - q.x);
    return isLabel(line.map((p) => p.text).join(" ")) ? line : undefined;
  };
  const before = (b: Box) => {
    const p = closest(texts(b.b - 3, b.t - 0.1).filter((p) => isLabel(p.text) && p.end <= b.l + 3 && b.l - p.end < 250), (p) => -p.end);
    return p && !marks(p.y, p.y + 3).some((m) => m !== b && on(m, p) && m.l >= p.end - 2 && m.r <= b.l + 2) ? p : undefined;
  };
  const above = (b: Box) =>
    b.sees
      ? closest(texts(b.t, b.t + 18).filter((p) => isLabel(p.text) && b.sees!(p)), (p) => Math.abs(p.x - b.l))
      : texts(b.t, b.t + 14)
          .filter((p) => p.x >= b.l - 6 && p.x < b.r && isLabel(p.text))
          // Words with a box of their own, or that stand in another box, belong there.
          .filter((p) => !marks(p.y, p.y + 3).some((m) => m !== b && on(m, p) && ((m.l >= p.end - 2 && m.l - p.end <= 24) || (p.x >= m.l - 3 && p.x < m.r) || (m.on !== undefined && p.x >= m.r - 2 && p.x - m.r <= 16))))
          .sort((p, q) => p.y - q.y || Math.abs(p.x - b.l) - Math.abs(q.x - b.l))[0];
  // A small box at the end of the line holds the Y or the N for the question before it, however far that is.
  const asked = (b: Box) => {
    if (b.r - b.l > 34) return undefined;
    const line = texts(b.b - 3, b.t - 0.1).filter((p) => p.end <= b.l + 3);
    const question = closest(line.filter((p) => /\p{L}{2}.*\?/u.test(p.text)), (p) => -p.end);
    // Another box between the two means that the question is that one's.
    if (!question || marks(question.y, question.y + 3).some((m) => m !== b && on(m, question) && m.l >= question.end - 2 && m.r <= b.l + 2)) return undefined;
    const number = closest(line.filter((p) => /^\d{1,2}[a-z]?\.$/.test(p.text) && p.end <= question.x + 2 && question.x - p.end < 20), (p) => -p.end);
    return [...(number ? [number] : []), question];
  };
  const labels = new Map(boxes.map((b) => [b, { inside: inside(b), before: before(b), above: above(b) }]));
  const below = boxesAt(boxes);
  const bare = (b: Box) => { const l = labels.get(b)!; return !l.inside && !l.before && !l.above; };
  // A box with another one right under it, and no label between them, is a cell in a column. Its heading belongs to the whole column.
  const column = (b: Box) => below(b.b - 20, b.b + 6).some((o) => o !== b && Math.abs(o.l - b.l) < 4 && o.t <= b.b + 6 && o.t < b.t - 2 && bare(o));
  const used = new Set<Piece>();
  // These come first, so that the box for the explanation doesn't take the question.
  const questions = new Map<Box, Piece[]>();
  for (const b of boxes) { const q = asked(b); if (q && !q.some((p) => used.has(p))) { questions.set(b, q); for (const p of q) used.add(p); } }
  // The box right under a question holds the explanation, so its words go on the question's line.
  const explains = new Map<Box, Box>();
  for (const [b, q] of questions) {
    const under = closest(below(b.b - 20, b.b + 4).filter((o) => o.value && o.r - o.l > 60 && o.t <= b.b + 6 && Math.abs(o.l - q[0].x) < 40 && !questions.has(o) && ![...explains.values()].includes(o)), (o) => -o.t);
    const l = under && labels.get(under)!;
    if (l && !l.inside && !l.before && (!l.above || q.includes(l.above))) explains.set(b, under);
  }
  const moved = new Set(explains.values());
  const pieces = boxes.filter((b) => !moved.has(b)).map((b): Piece => {
    const question = questions.get(b);
    if (question) return { x: b.l, end: b.r, y: question.at(-1)!.y, h: 9, text: [question.map((p) => p.text).join(" "), b.value || EMPTY, ...(explains.has(b) ? [explains.get(b)!.value] : [])].join(" | "), own: true };
    const { inside, before, above } = labels.get(b)!;
    const value = b.value || EMPTY;
    const cell = (y: number): Piece => ({ x: b.l, end: b.r, y, h: 9, text: value, cell: true });
    const own = (label: Piece[]): Piece => {
      for (const p of label) used.add(p);
      return { x: b.l, end: b.r, y: label[0].y, h: 9, text: `${label.map((p) => p.text).join(" ").replace(/\s*:$/, "")} | ${value}`, own: true };
    };
    const loose = b.tall ? b.t - 11 : b.b + Math.min(4, (b.t - b.b) / 4);
    if (inside && !inside.some((p) => used.has(p))) return own(inside);
    if (before && !used.has(before) && (b.l - before.end <= 30 || !(above && Math.abs(above.x - b.l) <= 8))) return cell(before.y);
    if (above && !used.has(above) && !column(b)) return own([above]);
    return cell(loose);
  });
  return [...text.filter((p) => !used.has(p)), ...pieces];
}

/** Words on the same height belong to the same line. A wide space between two of them is a new cell. */
function linesOf(pieces: Piece[]) {
  const lines: { y: number; parts: Piece[] }[] = [];
  for (const p of [...pieces].sort((a, b) => b.y - a.y)) {
    const line = lines.at(-1);
    if (line && line.y - p.y <= 3) line.parts.push(p);
    else lines.push({ y: p.y, parts: [p] });
  }
  return lines.flatMap(({ parts }) => {
    const sorted = parts.sort((a, b) => a.x - b.x);
    const row = sorted.filter((p) => !p.own).reduce((line, p, i, all) => line + (i === 0 ? "" : p.cell || all[i - 1].cell || p.x - all[i - 1].end > 14 ? " | " : " ") + p.text, "");
    return [...(row ? [row] : []), ...sorted.filter((p) => p.own).map((p) => p.text)];
  });
}

/** Words that the printed part of an ACORD form is full of. */
const printedWords = /\b(ACCEPT|ACORD|AGENCY|ALARM|AREA|BOILER|BUS|CARRIER|CELL|CENTRAL|CLAIM|CLASS|CODE|CORPORATION|COVERAGE|DATE|DEDUCTIBLE|DESCRIPTION|DISTANCE|FUEL|GONG|HEAT|HOME|INDIVIDUAL|INSIDE|INSURED|INTEREST|IS|ITEM|LIMIT|LOCAL|LOCATION|LOSS|NAME|NOT|NUMBER|OCCURRENCE|OTHER|OUTSIDE|OWNER|PARTNERSHIP|PER|POLICY|PREMISES|PREMIUM|REJECT|RESISTIVE|TENANT|TRUST|TYPE|YR|Y \/ N)\b/;
/**
 * ACORD is the standard form in US insurance. Printed to a PDF, it has no boxes
 * any more, and the answers are words like all the others. They still stand in
 * a font of their own, so this finds them by it.
 */
function typedOn<T extends { str: string; fontName: string; height: number }>(words: T[]): Set<T> {
  if (!words.some((w) => /\bACORD \d{2,3}\b/.test(w.str))) return new Set();
  const fonts = [...Map.groupBy(words, (w) => w.fontName).values()].sort((a, b) => b.length - a.length);
  return new Set(fonts.slice(1).filter((ws) => ws.filter((w) => printedWords.test(w.str)).length < ws.length / 4).flat().filter((w) => w.height < 16));
}
/** A tick that was printed: an X, or a font that holds nothing but ticks. */
const isTick = (w: { str: string; fontName: string }, all: { str: string; fontName: string }[]) => /^[xX\u2612\u2611\u2713-\u2718]$/.test(w.str.trim()) || (/^[34568]$/.test(w.str.trim()) && all.every((o) => o.fontName !== w.fontName || /^[34568]$/.test(o.str.trim())));

type Matrix = number[];
type Line = [x1: number, y1: number, x2: number, y2: number];
const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
/** What is drawn on the page: how much of it pictures cover, from 0 to 1, and the straight lines. */
function drawn({ fnArray, argsArray }: { fnArray: number[]; argsArray: any[] }, OPS: Record<string, number>, area: number) {
  const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  let now: Matrix = [1, 0, 0, 1, 0, 0];
  let covered = 0;
  const kept: Matrix[] = [];
  const lines: Line[] = [];
  const at = (x: number, y: number) => [now[0] * x + now[2] * y + now[4], now[1] * x + now[3] * y + now[5]];
  fnArray.forEach((f, i) => {
    if (f === OPS.save) kept.push(now);
    else if (f === OPS.restore || f === OPS.paintFormXObjectEnd) now = kept.pop() ?? now;
    else if (f === OPS.transform) now = times(now, argsArray[i]);
    else if (f === OPS.paintFormXObjectBegin) { kept.push(now); if (argsArray[i]?.[0]) now = times(now, argsArray[i][0]); }
    else if (images.has(f)) covered += Math.abs(now[0] * now[3] - now[1] * now[2]);
    else if (f === OPS.constructPath && argsArray[i][0] !== OPS.endPath && argsArray[i][1]?.[0]) {
      // A path is a row of numbers: 0 moves, 1 draws a line, 2 and 3 draw a curve, 4 closes it.
      const path = argsArray[i][1][0] as ArrayLike<number>;
      let [from, start] = [[0, 0], [0, 0]];
      for (let k = 0; k < path.length && lines.length < MOST_PIECES; ) {
        const does = path[k++];
        if (does === 4) { lines.push([...from, ...start] as Line); from = start; continue; }
        const long = does === 2 ? 6 : does === 3 ? 4 : 2;
        const to = at(path[k + long - 2], path[k + long - 1]);
        if (does === 0) start = to;
        else if (does === 1) lines.push([...from, ...to] as Line);
        from = to;
        k += long;
      }
    }
  });
  return { share: Math.min(1, covered / area), lines };
}

/** The text of each page. picture: it's a scan or a photo, so the text misses most of what a person sees. */
export async function pdfPages(data: Uint8Array, name: string, longest: number): Promise<{ text: string; picture: boolean }[]> {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  if (pdf.numPages > MOST_PAGES) throw new DocumentError(`${name} has ${pdf.numPages} pages. This version reads up to ${MOST_PAGES}.`);
  const { OPS } = await getResolvedPDFJS();
  const pages: { text: string; picture: boolean }[] = [];
  let [boxCount, pieceCount, length] = [0, 0, 0];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const [{ items }, notes] = await Promise.all([page.getTextContent(), page.getAnnotations() as Promise<Note[]>]);
    // 2 and 32 mean hidden. A person who opens the form doesn't see those, so they don't count.
    const shown = notes.filter((w) => !((w.annotationFlags ?? 0) & 34));
    const words = items.flatMap((i) => ("str" in i && i.str.trim() ? [i] : []));
    boxCount += shown.length;
    pieceCount += words.length;
    if (boxCount > MOST_BOXES || pieceCount > MOST_PIECES) throw new DocumentError(`${name} is too complex for this version. Send it in smaller parts.`);

    // A page can lie on its side. Most of its words show which way is up, and everything turns with them.
    const turnOf = (m: number[]) => ((Math.round(Math.atan2(m[1], m[0]) / (Math.PI / 2)) % 4) + 4) % 4;
    const weight = [0, 0, 0, 0];
    for (const i of words) weight[turnOf(i.transform)] += i.str.length;
    const turn = words.length ? weight.indexOf(Math.max(...weight)) : (page.rotate / 90) % 4;
    const turned = (x: number, y: number) => [[x, y], [y, -x], [-x, -y], [-y, x]][turn];
    const piece = (i: (typeof words)[number]) => { const [x, y] = turned(i.transform[4], i.transform[5]); return { x, end: x + i.width, y, h: i.height || Math.hypot(i.transform[2], i.transform[3]), text: i.str.trim(), raw: i.str }; };
    // Nobody sees what lies outside the page, and a box can claim to be kilometres high.
    const [left, bottom, right, top] = page.view;
    const inX = (x: number) => Math.min(right, Math.max(left, x));
    const inY = (y: number) => Math.min(top, Math.max(bottom, y));
    const boxOf = (w: Note, rest: Pick<Box, "value" | "tall" | "on">): Box[] => {
      const [[x1, y1], [x2, y2]] = [turned(inX(w.rect[0]), inY(w.rect[1])), turned(inX(w.rect[2]), inY(w.rect[3]))];
      return x1 === x2 || y1 === y2 ? [] : [{ l: Math.min(x1, x2), b: Math.min(y1, y2), r: Math.max(x1, x2), t: Math.max(y1, y2), ...rest }];
    };
    const flat = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v ?? "")).replace(/\s+/g, " ").trim();

    const ticks = shown.flatMap((w) => { const is = w.checkBox ? w.exportValue : w.radioButton ? w.buttonValue : undefined; return w.subtype === "Widget" && w.fieldType === "Btn" && (w.checkBox || w.radioButton) ? boxOf(w, { value: "", on: Boolean(is) && w.fieldValue === is }) : []; });
    const boxes = shown.flatMap((w) =>
      w.subtype === "Widget" && (w.fieldType === "Tx" || w.fieldType === "Ch")
        ? // A list can store a code for each choice. This takes the words that the page shows.
          boxOf(w, { value: flat([w.fieldValue ?? ""].flat().map((v) => w.options?.find((o) => o.exportValue === v)?.displayValue ?? v)), tall: w.multiLine })
        : // Words typed on top of a form with a PDF viewer.
          w.subtype === "FreeText" && flat((w.textContent ?? []).join(" ")) ? boxOf(w, { value: flat(w.textContent!.join(" ")) }) : [],
    );
    const beside = new Map<number, number>();
    for (const b of [...boxes, ...ticks]) { const row = Math.floor(b.b / 12); beside.set(row, (beside.get(row) ?? 0) + 1); }
    if (Math.max(0, ...beside.values()) > MOST_BESIDE) throw new DocumentError(`${name} is too complex for this version. Send it in smaller parts.`);
    const standing = words.filter((i) => turnOf(i.transform) === turn);
    const count = words.reduce((sum, w) => sum + w.str.length, 0);
    const typed = boxes.length ? new Set<(typeof words)[number]>() : typedOn(standing);
    const { share, lines: ruled } = count < 250 || typed.size ? drawn(await page.getOperatorList(), OPS, Math.abs((right - left) * (top - bottom)) || 1) : { share: 0, lines: [] };
    const sides = ruled.map(([a, b, c, d]) => { const [[x1, y1], [x2, y2]] = [turned(a, b), turned(c, d)]; return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]; });
    const [posts, level] = [sides.filter(([l, b, r, t]) => r - l < 1 && t - b > 3), sides.filter(([l, b, r, t]) => t - b < 1 && r - l > 3)];
    // The answers are often in a typewriter font, which has wide spaces.
    const parted = (from: number, to: number, y: number) => posts.some(([x, b, , t]) => x > from - 1 && x < to + 1 && b < y + 2 && t > y + 2);
    for (const p of joined([...typed].filter((w) => !isTick(w, words)).map(piece), [], 0.8, parted)) {
      // No line of the form runs between the label and the answer. Without any lines, they have to start at the same place.
      const sees = (q: Piece) => {
        const [from, to, mid] = [Math.min(p.x, q.x) + 1, Math.max(p.x, q.x) + 1, p.y + 2];
        if (!level.length) return Math.abs(p.x - q.x) <= 6;
        return !posts.some(([x, b, , t]) => x > from && x < to && b < mid && t > mid) && !level.some(([l, y, r]) => y > mid && y < q.y && l < p.x + 2 && r > p.x + 2);
      };
      boxes.push({ l: p.x - 2, b: p.y - 2, r: p.end + 2, t: p.y + 5, value: p.text, sees });
    }
    for (const w of typed) if (isTick(w, words)) { const p = piece(w); ticks.push({ l: p.x, b: p.y - 1, r: p.end, t: p.y + 8, value: "", on: true }); }
    const printed = joined(standing.filter((w) => !typed.has(w)).map(piece), [...boxes, ...ticks]);
    const lines = linesOf(filledIn(ticked(printed, ticks, boxes), boxes, ticks));
    // Words that run another way, such as a form number up the side, would break the lines they cross.
    lines.push(...words.filter((i) => turnOf(i.transform) !== turn).map((i) => i.str.trim()));
    // A scanner or a fax can print a line of its own over the picture, so a few words don't make it a page with text.
    // A line of nothing but empty boxes says nothing, and forms are full of them.
    const text = lines.map((l) => l.replace(/[^\S\n]+/g, " ").trim()).filter((l) => !/^(?:\[empty\]|\[ \]|[|\s])*$/.test(l)).join("\n");
    pages.push({ text, picture: (count < 60 && share > 0.3) || (new Set(printed.map((p) => Math.round(p.y / 4))).size <= 4 && share > 0.6) });
    length += text.length;
    if (length > longest) throw new DocumentError(`${name} is too long for this version. The limit is ${longest.toLocaleString("en-US")} characters.`);
    page.cleanup();
  }
  return pages;
}
