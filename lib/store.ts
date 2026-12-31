import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import samples from "../samples/data.json";
import { defaults, type Settings } from "../config/guide";
import { sha256 } from "./hash";
import type { Held } from "./policy-system";
import type { CaseState, RecordEvent, Submission } from "./types";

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
  count(key: string): Promise<number>;
  drop(keys: string[]): Promise<void>;
};

const KEEP_SECONDS = 60 * 60 * 24 * 60; // 60 days, well past the 14 the link must work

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
  count: async (k) => {
    const n = await redis<number>("INCR", k);
    if (n === 1) await redis("EXPIRE", k, 60 * 60 * 48);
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
  count: (k) =>
    inTurn(async () => {
      const n = Number((await read(k)) ?? 0) + 1;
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
  entries: (ws: string) => `ws:${ws}:entries`,
  lock: (ws: string, id: string) => `ws:${ws}:lock:${id}`,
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

export async function getState(ws: string, id: string): Promise<CaseState> {
  const found = await db.get(key.state(ws, id));
  return found ? (JSON.parse(found) as CaseState) : { id, stage: "arrived", replies: [], corrections: [] };
}
export const saveState = (ws: string, state: CaseState) => db.set(key.state(ws, state.id), JSON.stringify(state));

/** Every submission with its state, oldest first. */
export async function loadAll(ws: string): Promise<Held[]> {
  const subs = await listSubmissions(ws);
  return Promise.all(subs.map(async (submission) => ({ submission, state: await getState(ws, submission.id) })));
}

export type SettingsChange = { at: string; who: string; version: string; changes: string[] };
/** A person's yes to the agents: the model and the instructions. A rule change has its own, in the log. */
export type Approval = { version: string; who: string; at: string };
export type SavedSettings = { settings: Settings; log: SettingsChange[]; approvals?: Approval[] };
export async function getSettings(ws: string): Promise<SavedSettings> {
  const found = await db.get(key.settings(ws));
  return found ? (JSON.parse(found) as SavedSettings) : { settings: defaults, log: [] };
}
export const saveSettings = (ws: string, saved: SavedSettings) => db.set(key.settings(ws), JSON.stringify(saved));

/** One change to the rules or approvals at a time, so two can't undo each other. */
export async function changeSettings<T>(ws: string, job: (now: SavedSettings) => Promise<T>): Promise<T> {
  for (let i = 0; i < 50; i++) {
    if (await db.claim(key.rulesLock(ws), 15)) {
      try {
        return await job(await getSettings(ws));
      } finally {
        await db.drop([key.rulesLock(ws)]);
      }
    }
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 100));
  }
  throw new Error("The rules are busy.");
}

export const nextEntryNumber = (ws: string) => db.count(key.entries(ws));
/** One agent run at a time on a file. */
export const claimRun = (ws: string, id: string) => db.claim(key.lock(ws, id), 300);
export const endRun = (ws: string, id: string) => db.drop([key.lock(ws, id)]);
/** Counts one agent step against today's limit. */
export const stepAllowed = async () => (await db.count(key.steps())) <= Number(process.env.MAX_STEPS_PER_DAY || 150);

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
  const all = await listSubmissions(ws);
  await db.drop([...all.flatMap((s) => [key.state(ws, s.id), key.events(ws, s.id), key.lock(ws, s.id)]), key.own(ws), key.start(ws), key.entries(ws), key.settings(ws)]);
}
