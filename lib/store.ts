import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import samples from "../samples/data.json";
import { team, type Member } from "../config/client";
import { defaults, type Settings } from "../config/guide";
import { sha256 } from "./hash";
import type { Held } from "./policy-system";
import type { CaseState, Doc, RecordEvent, Submission } from "./types";

/**
 * Where work and records are kept. Two backends behind the same calls:
 * Redis over HTTP when its two settings exist, files in .data/ otherwise.
 * Each visitor gets a workspace of their own, so two people on the live link
 * never see each other's decisions.
 */
type Backend = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  push(key: string, value: string): Promise<void>;
  /** Adds what `make` gives for the list as it is now, with nothing in between. */
  append(key: string, make: (now: string[]) => string[]): Promise<void>;
  /** True for the first caller, until it lets go or the time is up. */
  claim(key: string, seconds: number): Promise<boolean>;
  list(key: string): Promise<string[]>;
  /** One more, or so many, kept for so long after the last time. */
  count(key: string, seconds: number, by?: number): Promise<number>;
  drop(keys: string[]): Promise<void>;
};

const KEEP_SECONDS = 60 * 60 * 24 * 60; // 60 days, well past the 14 the link must work
const TWO_DAYS = 60 * 60 * 48; // for what is counted by the day

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis<T>(...command: (string | number)[]): Promise<T> {
  const res = await fetch(url!, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`The record store answered ${res.status}.`);
  return ((await res.json()) as { result: T }).result;
}

const redisBackend: Backend = {
  get: (k) => redis<string | null>("GET", k),
  set: async (k, v) => void (await redis("SET", k, v, "EX", KEEP_SECONDS)),
  push: async (k, v) => {
    await redis("RPUSH", k, v);
    await redis("EXPIRE", k, KEEP_SECONDS);
  },
  append: async (k, make) => {
    for (let i = 0; i < 20; i++) {
      const now = await redis<string[]>("LRANGE", k, 0, -1);
      const more = make(now);
      // Adds only when nobody else did since the read. Otherwise it reads again.
      if (await redis<number>("EVAL", "if redis.call('LLEN', KEYS[1]) ~= tonumber(ARGV[1]) then return 0 end for i = 3, #ARGV do redis.call('RPUSH', KEYS[1], ARGV[i]) end redis.call('EXPIRE', KEYS[1], ARGV[2]) return 1", 1, k, now.length, KEEP_SECONDS, ...more)) return;
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 120));
    }
    throw new Error("The record is busy.");
  },
  claim: async (k, seconds) => (await redis<string | null>("SET", k, "1", "NX", "EX", seconds)) === "OK",
  list: (k) => redis<string[]>("LRANGE", k, 0, -1),
  count: async (k, seconds, by = 1) => {
    const n = await redis<number>("INCRBY", k, by);
    await redis("EXPIRE", k, seconds);
    return n;
  },
  drop: async (keys) => void (keys.length && (await redis("DEL", ...keys))),
};

// Vercel lets an app write only to a temporary folder, and every server has its own. Enough to look around, so a real site there needs Redis.
const dir = process.env.VERCEL ? path.join(tmpdir(), "desk-data") : path.join(/* turbopackIgnore: true */ process.cwd(), ".data");
const file = (k: string) => path.join(dir, k.replace(/[^a-z0-9-]+/gi, "_") + ".json");
const read = async (k: string) => {
  try {
    return await fs.readFile(file(k), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
};
const write = async (k: string, v: string) => {
  await fs.mkdir(dir, { recursive: true });
  const temporary = `${file(k)}.${randomUUID()}`;
  await fs.writeFile(temporary, v);
  await fs.rename(temporary, file(k));
};
let queue: Promise<unknown> = Promise.resolve();
/** One change at a time, so two requests can't overwrite each other's file. */
const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
};

const fileBackend: Backend = {
  get: read,
  set: (k, v) => inTurn(() => write(k, v)),
  push: (k, v) => inTurn(async () => write(k, JSON.stringify([...JSON.parse((await read(k)) ?? "[]"), v]))),
  append: (k, make) => inTurn(async () => { const now = JSON.parse((await read(k)) ?? "[]") as string[]; await write(k, JSON.stringify([...now, ...make(now)])); }),
  claim: (k, seconds) => inTurn(async () => { if (Number((await read(k)) ?? 0) > Date.now()) return false; await write(k, String(Date.now() + seconds * 1000)); return true; }),
  list: async (k) => JSON.parse((await read(k)) ?? "[]"),
  count: (k, _, by = 1) =>
    inTurn(async () => {
      const n = Number((await read(k)) ?? 0) + by;
      await write(k, String(n));
      return n;
    }),
  drop: (keys) => inTurn(async () => void (await Promise.all(keys.map((k) => fs.rm(file(k), { force: true }))))),
};

const db: Backend = url && token ? redisBackend : fileBackend;

/** True on a host that throws its disk away, when no Redis is set up. */
export const recordsAreTemporary = !(url && token) && Boolean(process.env.VERCEL);

const key = {
  start: (ws: string) => `ws:${ws}:start`,
  own: (ws: string) => `ws:${ws}:submissions`,
  state: (ws: string, id: string) => `ws:${ws}:case:${id}`,
  events: (ws: string, id: string) => `ws:${ws}:events:${id}`,
  settings: (ws: string) => `ws:${ws}:settings`,
  rulesLock: (ws: string) => `ws:${ws}:settings-lock`,
  handLock: (ws: string) => `ws:${ws}:hand-out`,
  original: (ws: string, kept: string) => `ws:${ws}:original:${kept}`,
  originals: (ws: string) => `ws:${ws}:originals`,
  allOriginals: (period: number) => `originals:${period}`,
  editLock: (ws: string, id: string) => `ws:${ws}:edit:${id}`,
  entries: (ws: string) => `ws:${ws}:entries`,
  lock: (ws: string, id: string) => `ws:${ws}:lock:${id}`,
  read: (ws: string, id: string, doc: string) => `ws:${ws}:read:${id}:${doc}`,
  scansHere: (ws: string) => `scans:${new Date().toISOString().slice(0, 10)}:${ws}`,
  scans: () => `scans:${new Date().toISOString().slice(0, 10)}`,
  steps: () => `steps:${new Date().toISOString().slice(0, 10)}`,
};

/** The samples arrive a few hours before each visitor's first look. */
async function startOf(ws: string) {
  const found = await db.get(key.start(ws));
  if (found) return Number(found);
  const now = Date.now();
  await db.set(key.start(ws), String(now));
  return now;
}

async function listSubmissions(ws: string): Promise<Submission[]> {
  const [start, own] = await Promise.all([startOf(ws), db.list(key.own(ws))]);
  const made = samples.map(({ hoursAgo, ...s }) => ({ ...s, sample: true, received: new Date(start - hoursAgo * 3_600_000).toISOString() }) as Submission);
  return [...made, ...own.map((x) => JSON.parse(x) as Submission)].sort((a, b) => a.received.localeCompare(b.received));
}
export async function addSubmission(ws: string, s: Submission) {
  await db.push(key.own(ws), JSON.stringify(s));
}

/** A scan gets typed out after the upload. Past this, nobody waits for it any more, and it counts as unread. */
const SCAN_ENDS = 170_000;
const late = (since: string, by = SCAN_ENDS) => Date.now() - Date.parse(since) > by;
export async function saveTyped(ws: string, id: string, doc: Doc, since: string) {
  // Saved only while someone waits, so a document can't change under a decision.
  if (!late(since, SCAN_ENDS - 5_000)) await db.set(key.read(ws, id, doc.id), JSON.stringify({ since, doc }));
}
const typedOut = (ws: string, id: string, docs: Doc[]) =>
  Promise.all(
    docs.map(async (d): Promise<Doc> => {
      if (!d.pending) return d;
      const found = await db.get(key.read(ws, id, d.id));
      const done = found && (JSON.parse(found) as { since: string; doc: Doc });
      // After "Start over" a new file can have the id of an old one.
      if (done && done.since === d.pending) return done.doc;
      const { pending, ...rest } = d;
      return late(pending) ? { ...rest, unread: `${d.fileName} is a scan, and typing it out took too long.` } : d;
    }),
  );

export async function getState(ws: string, id: string): Promise<CaseState> {
  const found = await db.get(key.state(ws, id));
  if (found) {
    const state = JSON.parse(found) as CaseState;
    return { ...state, replies: await typedOut(ws, id, state.replies) };
  }
  return { id, stage: "arrived", replies: [], corrections: [] };
}

export const saveState = (ws: string, state: CaseState) => db.set(key.state(ws, state.id), JSON.stringify(state));

/** Every submission with its state, oldest first. */
export async function loadAll(ws: string): Promise<Held[]> {
  const subs = await listSubmissions(ws);
  return Promise.all(subs.map(async (s) => { const [docs, state] = await Promise.all([typedOut(ws, s.id, s.docs), getState(ws, s.id)]); return { submission: { ...s, docs }, state }; }));
}

export type SettingsChange = { at: string; who: string; version: string; changes: string[] };
/** A person's yes to the agents: the model and the instructions. A rule change has its own, in the log. */
export type Approval = { version: string; who: string; at: string };
export type SavedSettings = { settings: Settings; log: SettingsChange[]; approvals?: Approval[]; /** Not one of the rules: who works here has nothing to do with what the agents say. */ team?: Member[] };
export async function getSettings(ws: string): Promise<SavedSettings & { team: Member[] }> {
  const found = await db.get(key.settings(ws));
  if (!found) return { settings: defaults, log: [], team };
  const saved = JSON.parse(found) as SavedSettings;
  // A rule that was added to the desk later starts at its default.
  return { ...saved, team: saved.team ?? team, settings: { ...defaults, ...saved.settings } };
}
export const saveSettings = (ws: string, saved: SavedSettings) => db.set(key.settings(ws), JSON.stringify(saved));

/** One job at a time, so two can't undo each other. */
async function alone<T>(lock: string, job: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 150; i++) {
    if (await db.claim(lock, 15)) {
      try {
        return await job();
      } finally {
        await db.drop([lock]);
      }
    }
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 100));
  }
  throw new Error("Someone else is changing this.");
}
/** One change to the rules or approvals at a time. */
export const changeSettings = <T>(ws: string, job: (now: SavedSettings & { team: Member[] }) => Promise<T>) => alone(key.rulesLock(ws), async () => job(await getSettings(ws)));
/** One change to a file at a time. The job has to load the file itself. */
export const changeCase = <T>(ws: string, id: string, job: () => Promise<T>) => alone(key.editLock(ws, id), job);

export const nextEntryNumber = (ws: string) => db.count(key.entries(ws), KEEP_SECONDS);
/** Files are given out one at a time, so two that finish together don't both go to the same person. */
export const handOut = <T>(ws: string, job: () => Promise<T>) => alone(key.handLock(ws), job);

/** One agent run at a time on a file. */
export const claimRun = (ws: string, id: string) => db.claim(key.lock(ws, id), 300);
export const endRun = (ws: string, id: string) => db.drop([key.lock(ws, id)]);
/** Counts one agent step against today's limit. */
export const stepAllowed = async () => (await db.count(key.steps(), TWO_DAYS)) <= stepsPerDay;
const stepsPerDay = Number(process.env.MAX_STEPS_PER_DAY || 150);
/** Scans cost a step too. One visitor can't use up the day, and all of them together leave room for the agents. */
export const scanAllowed = async (ws: string) => (await db.count(key.scansHere(ws), TWO_DAYS)) <= 10 && (await db.count(key.scans(), TWO_DAYS)) <= stepsPerDay / 3 && (await stepAllowed());

/* ---------- the files as they came ---------- */

/** What one visitor's files may take up, and everyone's together. The free store holds 256 MB. */
const MOST_HERE = 30_000_000;
const MOST_ALL = 160_000_000;
/**
 * Files expire by themselves, so they are counted by the twenty days in which
 * they came, and each of those counts expires too. The last four cover every
 * file that can still be there.
 */
const periodNow = () => Math.floor(Date.now() / (20 * 86_400_000));
const isLive = (period: number) => period > periodNow() - 4;
/** One file that was stored. With a size below zero, one that was taken out again. */
type Stored = { kept: string; size: number; period: number };
const storedHere = async (ws: string) => (await db.list(key.originals(ws))).map((x) => JSON.parse(x) as Stored);
const total = (list: Stored[]) => list.filter((x) => isLive(x.period)).reduce((n, x) => n + x.size, 0);

/**
 * Keeps a file as it came, because words can be read wrong and a person has to
 * be able to compare. Gives the id to find it by, or nothing when the demo's
 * store is full. Then only the text is there, and the screen says so.
 */
export async function saveOriginal(ws: string, data: Uint8Array): Promise<string | undefined> {
  const text = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64");
  const one: Stored = { kept: randomUUID(), size: text.length, period: periodNow() };
  await db.push(key.originals(ws), JSON.stringify(one));
  const [here, now, ...before] = await Promise.all([storedHere(ws), db.count(key.allOriginals(one.period), KEEP_SECONDS, one.size), ...[1, 2, 3].map(async (n) => Number((await db.get(key.allOriginals(one.period - n))) ?? 0))]);
  // The files of one mail are saved together. Each counts only those before it, so the first ones still fit when the last doesn't.
  const mine = here.slice(0, here.findIndex((x) => x.kept === one.kept) + 1);
  const taken = here.slice(mine.length).filter((x) => x.size < 0 && mine.some((y) => y.kept === x.kept));
  const full = total([...mine, ...taken]) > MOST_HERE || before.reduce((n, x) => n + x, now) > MOST_ALL;
  const saved = !full && (await db.set(key.original(ws, one.kept), text).then(() => true, (e) => (console.error("keeping an original failed", e), false)));
  if (saved) return one.kept;
  await dropOriginals(ws, [one.kept]);
}
/** Takes files out again, for example when the mail they came with was refused. */
export async function dropOriginals(ws: string, kept: string[]) {
  if (!kept.length) return;
  const gone = (await storedHere(ws)).filter((x) => kept.includes(x.kept) && x.size > 0);
  await db.drop(gone.map((x) => key.original(ws, x.kept)));
  for (const x of gone) {
    await db.push(key.originals(ws), JSON.stringify({ ...x, size: -x.size }));
    if (isLive(x.period)) await db.count(key.allOriginals(x.period), KEEP_SECONDS, -x.size);
  }
}
export async function getOriginal(ws: string, kept: string): Promise<Uint8Array | null> {
  const found = await db.get(key.original(ws, kept));
  return found ? new Uint8Array(Buffer.from(found, "base64")) : null;
}

/* ---------- the record ---------- */

export async function getEvents(ws: string, sub: Submission): Promise<RecordEvent[]> {
  const saved = (await db.list(key.events(ws, sub.id))).map((x) => JSON.parse(x) as RecordEvent);
  return saved.length ? saved : [firstEvent(sub)];
}
function firstEvent(sub: Submission): RecordEvent {
  const body = { seq: 1, at: sub.received, who: `${sub.broker.name}, ${sub.broker.firm}`, role: "broker", what: "Sent the submission", detail: { subject: sub.subject, documents: sub.docs.map((d) => ({ name: d.fileName, sha256: d.sha256 })) }, previousHash: "" };
  return { ...body, hash: hashOf(body) };
}
const hashOf = (e: Omit<RecordEvent, "hash">) => sha256(JSON.stringify(e));

/** Adds a line. It carries the hash of the line before, so a later edit shows. */
export async function addEvent(ws: string, sub: Submission, e: Pick<RecordEvent, "who" | "role" | "what" | "detail">) {
  await db.append(key.events(ws, sub.id), (now) => {
    const last = now.length ? (JSON.parse(now.at(-1)!) as RecordEvent) : firstEvent(sub);
    const body = { seq: last.seq + 1, at: new Date().toISOString(), who: e.who, role: e.role, what: e.what, detail: e.detail ?? null, previousHash: last.hash };
    return [...(now.length ? [] : [JSON.stringify(last)]), JSON.stringify({ ...body, hash: hashOf(body) })];
  });
}

/** True when no line was changed, or removed from the middle, since it was written. */
export const recordIntact = (events: RecordEvent[]) => events.every(({ hash, ...rest }, i) => hash === hashOf(rest) && rest.previousHash === (events[i - 1]?.hash ?? ""));

export async function resetWorkspace(ws: string) {
  const all = await loadAll(ws);
  const files = await storedHere(ws);
  for (const period of new Set(files.map((x) => x.period).filter(isLive))) await db.count(key.allOriginals(period), KEEP_SECONDS, -total(files.filter((x) => x.period === period)));
  await db.drop([...all.flatMap(({ submission: s, state }) => [key.state(ws, s.id), key.events(ws, s.id), key.lock(ws, s.id), ...[...s.docs, ...state.replies].filter((d) => d.scanned || d.unread || d.unseen || d.pending).map((d) => key.read(ws, s.id, d.id))]), ...files.map((x) => key.original(ws, x.kept)), key.originals(ws), key.own(ws), key.start(ws), key.entries(ws), key.settings(ws)]);
}
