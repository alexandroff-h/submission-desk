import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { staff, team, type Member } from "../config/client";
import { defaults } from "../config/guide";
import type { Held } from "../lib/policy-system";
import { stepNames } from "../lib/types";
import { everySample, expected, inbox } from "./samples";

process.chdir(mkdtempSync(path.join(tmpdir(), "desk-team-")));
for (const k of ["ANTHROPIC_API_KEY", "AGENT_MODE", "KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"]) delete process.env[k];

let agents: typeof import("../lib/agents");
let store: typeof import("../lib/store");
let actions: typeof import("../lib/actions");
let first: typeof import("../lib/first-reply");
let cases: typeof import("../lib/case");
before(async () => {
  agents = await import("../lib/agents");
  store = await import("../lib/store");
  actions = await import("../lib/actions");
  first = await import("../lib/first-reply");
  cases = await import("../lib/case");
});
const people = staff(defaults);
const who = (id: string) => people.find((p) => p.id === id)!;
const load = async (ws: string, id: string) => (await store.loadAll(ws)).find((h) => h.submission.id === id)!;
const view = async (ws: string, id: string, person = people[0], members = team) => cases.viewOf(await load(ws, id), await store.loadAll(ws), person, defaults, members);

/** What the run route does for a file, from the first agent to the person who gets it. */
async function through(ws: string, id: string, members: Member[] = team) {
  let self = await load(ws, id);
  const all = () => store.loadAll(ws);
  for (const step of stepNames) {
    const job = async (): Promise<Held> => ({ ...self, state: await agents.runStep(step, self, await all(), defaults) });
    const ran = step === "reader" ? await first.withFirstReply(ws, self, await all(), defaults, job) : await job();
    self = { ...self, state: { ...ran.state, receipts: (await store.getState(ws, id)).receipts } };
    await store.saveState(ws, self.state);
  }
  self = { ...self, state: await first.withTheRest(ws, self, await all(), defaults) };
  self = { ...self, state: await first.closeIfAsked(ws, self, await all(), defaults, members) };
  return { ...self, state: await actions.handOn(ws, self, await all(), defaults, members) };
}
const act = async (ws: string, id: string, person: string, action: import("../lib/actions").Action, members = team) => {
  const all = await store.loadAll(ws);
  await actions.act(ws, all.find((h) => h.submission.id === id)!, all, staff(defaults, members).find((p) => p.id === person)!, action, defaults, members);
  return load(ws, id);
};

test("the whole inbox: an assistant is left with the one thing that only a person can settle", async () => {
  const at: Record<string, string> = {};
  for (const h of inbox()) { const { state } = await through("all", h.submission.id); at[h.submission.id] = state.assignee ?? state.stage; }
  assert.deepEqual(Object.keys(at).filter((id) => ["nora", "ben"].includes(at[id])), ["orrin-cold-storage-halden", "orrin-cold-storage-pike"], "two brokers for one business");
  assert.deepEqual(Object.keys(at).filter((id) => at[id] === "broker").sort(), ["delmar-print-works", "lakefront-self-storage", "lanternhill-party-supply", "ridgeway-foods", "tolland-furniture"]);
  // Kessler, Sparrowhawk, Coral Bay and Copper Finch are for an underwriter, two each. Benning is above both limits.
  assert.deepEqual(Object.values(at).filter((x) => x === "owen" || x === "priya").sort(), ["owen", "owen", "priya", "priya"]);
  assert.equal(at["benning-hotels"], "grant");
  assert.equal(at["orrin-cold-storage-halden"], at["orrin-cold-storage-pike"], "one person sorts out both");
  for (const h of await store.loadAll("all")) assert.equal(h.state.final, undefined, "nobody has decided anything");
});

test("a clean file goes straight to an underwriter, with the draft in the policy system and the reason in the record", async () => {
  const self = await through("clean", "kessler-machine-shop");
  assert.deepEqual([self.state.stage, self.state.assignee, self.state.policy!.status], ["underwriter", "owen", "Draft"]);
  const last = (await store.getEvents("clean", self.submission)).at(-1)!;
  assert.equal(last.what, "Went straight to Owen Marsh, because nothing is left to ask");
  assert.match((last.detail as any).person, /fewest open files \(0\) of 2 people/);
  await assert.rejects(act("clean", "kessler-machine-shop", "nora", { type: "pass" }), /with Owen Marsh now/);
});

test("who gets it: the fewest open files, nobody who is away, and the next role up when all are away", async () => {
  const away = (...ids: string[]) => team.map((p) => (ids.includes(p.id) ? { ...p, away: true } : p));
  await through("load", "kessler-machine-shop");
  assert.equal((await through("load", "copper-finch-distilling")).state.assignee, "priya");
  assert.equal((await through("away", "kessler-machine-shop", away("owen"))).state.assignee, "priya");
  const up = await through("up", "kessler-machine-shop", away("owen", "priya"));
  assert.deepEqual([up.state.stage, up.state.assignee], ["senior", "ruth"]);
});

test("a colleague in the same role can take a file over, and nobody else can", async () => {
  const id = "kessler-machine-shop";
  await through("take", id);
  await assert.rejects(act("take", id, "priya", { type: "decide", decision: "decline", reason: "Not for us at all" }), /with Owen Marsh now/);
  await assert.rejects(act("take", id, "ruth", { type: "take" }), /colleague in your role/);
  const self = await act("take", id, "priya", { type: "take" });
  assert.equal(self.state.assignee, "priya");
  assert.deepEqual([(await view("take", id, who("priya"))).mine, (await view("take", id, who("owen"))).mine], [true, false]);
});

test("someone is away or leaves: colleagues get the open files, and the record says so", async () => {
  const id = "kessler-machine-shop";
  await through("leave", id);
  const members = team.filter((p) => p.id !== "owen");
  assert.equal(await actions.shareOut("leave", await store.loadAll("leave"), who("owen"), who("grant"), members), 1);
  const self = await load("leave", id);
  assert.equal(self.state.assignee, "priya");
  assert.match(JSON.stringify(await store.getEvents("leave", self.submission)), /Moved from Owen Marsh to Priya Nair/);
  // Without any colleague it stays, and anyone in the role can go on.
  await store.saveState("leave", { ...self.state, assignee: "gone" });
  assert.equal((await view("leave", id, who("priya"), members)).mine, true);
});

test("a red-flag word that the files don't explain: one neutral question, and the answer settles it", async () => {
  const id = "lanternhill-party-supply";
  const self = await through("ask", id);
  const asked = self.state.receipts!.filter((r) => r.words);
  assert.equal(asked.length, 1);
  assert.match(asked[0].body, /Your files mention fireworks\. Does the business make, sell, store or use any\?/);
  assert.match(asked[0].body, /Already in your files\? Ask a person to check\./);
  assert.doesNotMatch(asked[0].body, /insure|declin|red flag/i);
  assert.equal(self.state.stage, "broker");
  await actions.addReply("ask", await load("ask", id), who("nora"), [self.submission.sampleReply!]);
  const done = await through("ask", id);
  assert.deepEqual([done.state.stage, done.state.triage!.recommendation, done.state.receipts!.filter((r) => r.words).length], ["underwriter", "quote", 1]);
});

test("a vague second answer isn't asked again: a person gets it, and can settle it with a reason", async () => {
  const id = "lanternhill-party-supply";
  const self = await through("vague", id);
  await actions.addReply("vague", self, who("nora"), [{ ...self.submission.sampleReply!, text: "Good question about the fireworks, will find out." }]);
  let now = await load("vague", id);
  // The agents still can't tell.
  const before = self.state;
  await store.saveState("vague", { ...now.state, reader: before.reader, checker: before.checker, triage: { ...before.triage!, seen: [...before.triage!.seen!, "firework/reply-1/Good question about the fireworks, will find out."] } });
  const open = (await view("vague", id)).open;
  assert.deepEqual(open.map((i) => i.title), ["Do they make, sell or store fireworks?"]);
  await first.withTheRest("vague", await load("vague", id), await store.loadAll("vague"), defaults);
  assert.equal((await load("vague", id)).state.receipts!.filter((r) => r.words).length, 1, "the same question doesn't go out twice");
  await first.closeIfAsked("vague", await load("vague", id), await store.loadAll("vague"), defaults);
  assert.equal((await actions.handOn("vague", await load("vague", id), await store.loadAll("vague"), defaults)).assignee, "nora");
  await act("vague", id, "nora", { type: "settle", title: open[0].title, reason: "I called them. They only sell paper goods." });
  const v = await view("vague", id);
  assert.deepEqual([v.open, v.outcome, v.rules!.cleared.map((c) => c.by)], [[], "quote", ["Nora Pell"]]);
});

test("the broker says the answer is in the files: a person gets it, and the file leaves the waiting list", async () => {
  const id = "tolland-furniture";
  const self = await through("person", id);
  assert.equal(self.state.stage, "broker");
  await actions.askPerson("person", self, await store.loadAll("person"), "See page 2", defaults);
  const now = await load("person", id);
  assert.deepEqual([now.state.stage, now.state.assignee, now.state.handover!.check, now.state.handover!.reason], ["assistant", "nora", true, "See page 2"]);
  await assert.rejects(actions.askPerson("person", now, await store.loadAll("person"), "", defaults), /A person has your files already/);
  assert.equal((await first.closeIfAsked("person", now, await store.loadAll("person"), defaults)).stage, "assistant", "it doesn't go back to waiting by itself");
});

test("every reason can be checked: each one opens its own line, document or fact", async () => {
  const { spotsFor } = await import("../lib/proof");
  for (const key of Object.keys(expected)) {
    const all = everySample();
    let self = all.find((h) => h.submission.id === key.split("+")[0])!;
    if (key.endsWith("+reply")) self = { ...self, state: { ...self.state, replies: [self.submission.sampleReply!] } };
    for (const step of stepNames) self = { ...self, state: await agents.runStep(step, self, all, defaults) };
    const v = cases.viewOf(self, all, people[0], defaults);
    const docs = [...self.submission.docs, ...self.state.replies];
    const good = (s: import("../lib/proof").Spot) => (s.fact ? true : docs.some((d) => d.id === s.doc && (!s.quote || d.text.replace(/\s+/g, " ").toLowerCase().includes(s.quote.replace(/\s+/g, " ").toLowerCase()))));
    for (const r of v.confidence!.reasons) assert.ok(r.see.length && r.see.every(good), `${key}: ${r.text}`);
    for (const h of v.rules!.hits) { const s = spotsFor(h.id, v.facts, { ...v.rules!, hits: [h] }, docs); assert.ok(s.length, `${key}: ${h.text}`); assert.ok(s.every(good), `${key}: ${h.id}`); }
    const score = 97 - v.confidence!.reasons.reduce((n, r) => n + (r.points ?? 0), 0);
    assert.equal(v.confidence!.score, Math.max(5, score), `${key}: the points add up`);
  }
});

test("the original stays as it came, and starting over removes it", async () => {
  const { docsFrom } = await import("../lib/http");
  const form = new FormData();
  const bytes = Buffer.from("Location,Year built\nAkron,1994\n");
  form.append("files", new File([bytes], "sites.csv"));
  form.append("files", new File([Buffer.from("%PDF-1.4 broken")], "scan.pdf"));
  const docs = await docsFrom("keep", form, "", "note", undefined, "mine");
  assert.deepEqual(docs.map((d) => [d.kept, d.url]), [[true, "/api/cases/mine/files/file1"], [true, "/api/cases/mine/files/file2"]], "also the one that couldn't be read");
  assert.deepEqual(Buffer.from((await store.getOriginal("keep", "mine", "file1"))!), bytes);
  assert.equal(await store.getOriginal("other", "mine", "file1"), null, "another visitor can't see it");
  await store.addSubmission("keep", { ...inbox()[0].submission, id: "mine", docs, sample: false });
  await store.resetWorkspace("keep");
  assert.equal(await store.getOriginal("keep", "mine", "file1"), null);
});
