import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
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
  await actions.addReply("ask", await load("ask", id), [self.submission.sampleReply!]);
  const done = await through("ask", id);
  assert.deepEqual([done.state.stage, done.state.triage!.recommendation, done.state.receipts!.filter((r) => r.words).length], ["underwriter", "quote", 1]);
});

test("a vague second answer isn't asked again: a person gets it, and can settle it with a reason", async () => {
  const id = "lanternhill-party-supply";
  const self = await through("vague", id);
  await actions.addReply("vague", self, [{ ...self.submission.sampleReply!, text: "Good question about the fireworks, will find out." }]);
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

test("the original stays as it came, a refused mail leaves nothing, and starting over clears it", async () => {
  const { docsFrom } = await import("../lib/http");
  const form = new FormData();
  const bytes = Buffer.from("Location,Year built\nAkron,1994\n");
  form.append("files", new File([bytes], "sites.csv"));
  form.append("files", new File([Buffer.from("%PDF-1.4 broken")], "scan.pdf"));
  const names = () => readdirSync(".data");
  const counted = () => names().filter((f) => f.startsWith("originals_")).reduce((n, f) => n + Number(readFileSync(path.join(".data", f), "utf8")), 0);
  const stored = () => names().filter((f) => f.includes("_original_")).length;
  const docs = await docsFrom("keep", form, "", "note", undefined, "mine");
  assert.ok(docs.every((d, i) => d.kept && d.url === `/api/cases/mine/files/file${i + 1}?v=${d.kept}`), "also the one that couldn't be read");
  assert.deepEqual(Buffer.from((await store.getOriginal("keep", docs[0].kept!))!), bytes);
  assert.equal(await store.getOriginal("other", docs[0].kept!), null, "another visitor can't see it");
  const again = await docsFrom("keep", form, "", "note", undefined, "mine");
  assert.notEqual(again[0].kept, docs[0].kept, "the same name never overwrites an earlier file");
  await store.dropOriginals("keep", again.map((d) => d.kept!));
  assert.equal(stored(), 2);
  const long = new FormData();
  for (const n of [1, 2, 3]) long.append("files", new File(["a line of text\n".repeat(5_500)], `${n}.txt`));
  await assert.rejects(docsFrom("keep", long, "", "note", undefined, "mine"), /too much text/);
  assert.equal(stored(), 2, "a refused mail leaves no files");
  assert.ok(counted() > 0);
  await store.resetWorkspace("keep");
  assert.equal(await store.getOriginal("keep", docs[0].kept!), null);
  assert.deepEqual([stored(), counted()], [0, 0]);
});

test("an early note about a bad file doesn't swallow the other questions", async () => {
  const id = "lanternhill-party-supply";
  const sub = (await load("early", id)).submission;
  const bad = { id: "file9", kind: "other" as const, fileName: "photo.pdf", text: "", sha256: "x", unread: "photo.pdf couldn't be opened." };
  const self: Held = { submission: { ...sub, docs: [...sub.docs, bad] }, state: await store.getState("early", id) };
  const slow = async () => { await new Promise((r) => setTimeout(r, 60)); return { ...self, state: await agents.runStep("reader", self, [self], defaults) }; };
  const ran = await first.withFirstReply("early", { ...self, submission: { ...self.submission, received: new Date().toISOString() } }, [self], defaults, slow, 5);
  let now: Held = { ...self, state: { ...ran.state, receipts: (await store.getState("early", id)).receipts } };
  assert.deepEqual(now.state.receipts!.map((r) => [r.early, r.files.length]), [[true, 1]]);
  for (const s of ["checker", "triage"] as const) now = { ...now, state: await agents.runStep(s, now, [now], defaults) };
  await store.saveState("early", now.state);
  now = { ...now, state: await first.withTheRest("early", now, [now], defaults) };
  assert.deepEqual(now.state.receipts!.map((r) => [r.files.length, r.words?.length ?? 0]), [[1, 0], [0, 1]], "the word is asked about, and the file isn't asked for twice");
  assert.equal((await first.closeIfAsked("early", now, [now], defaults)).stage, "broker");
});

const noUnderwriters = team.map((p) => (p.role === "underwriter" ? { ...p, away: true } : p));

test("a second look goes above the person who declined, also when they have left since", async () => {
  const id = "kessler-machine-shop";
  const by = (await through("gone", id, noUnderwriters)).state.assignee!;
  const done = await act("gone", id, by, { type: "decide", decision: "decline", reason: "Not something we want to insure" }, noUnderwriters);
  assert.equal(done.state.final!.role, "senior");
  assert.equal((await view("gone", id, people[0], team.filter((p) => p.id !== by))).to.again.id, "grant");
});

test("when everyone in a role is away, the record says why the file went higher", async () => {
  const self = await through("why", "kessler-machine-shop", noUnderwriters);
  const last = (await store.getEvents("why", self.submission)).at(-1)!;
  assert.match((last.detail as any).route, /no rule sends it higher\. Every underwriter is away, so it goes to a senior underwriter$/);
});

test("an undone value leaves nothing behind, and a named broker isn't called a corrected value", async () => {
  const id = "kessler-machine-shop";
  await through("undo", id);
  const reasons = async (ws: string, x: string) => (await view(ws, x)).confidence!.reasons;
  const was = await view("undo", id);
  const at = { field: "year_built" as const, location: was.facts.find((f) => f.field === "year_built")!.location };
  await act("undo", id, "owen", { type: "correct", ...at, value: "1990" });
  const typed = (await reasons("undo", id)).find((r) => /corrected after/.test(r.text))!;
  assert.deepEqual([typed.points, typed.see.length], [15, 1]);
  await act("undo", id, "owen", { type: "undo", ...at });
  assert.deepEqual((await view("undo", id)).confidence, was.confidence);
  // The agents ran again with this value, so taking it out leaves their answer behind, whatever is typed and undone next.
  await act("undo", id, "owen", { type: "correct", ...at, value: "1990" });
  const seen = (await load("undo", id)).state;
  await new Promise((r) => setTimeout(r, 5));
  await store.saveState("undo", { ...seen, stale: false, triage: { ...seen.triage!, run: { ...seen.triage!.run, mode: "live", at: new Date().toISOString() } } });
  await new Promise((r) => setTimeout(r, 5));
  await act("undo", id, "owen", { type: "correct", field: "revenue", location: null, value: "$5,000,000" });
  await act("undo", id, "owen", { type: "undo", ...at });
  const left = await act("undo", id, "owen", { type: "undo", field: "revenue", location: null });
  assert.deepEqual([left.state.corrections.length, left.state.stale], [0, true]);
  assert.match((await reasons("undo", id)).map((r) => r.text).join(" "), /Something changed after the agents finished/);

  for (const x of ["orrin-cold-storage-halden", "orrin-cold-storage-pike"]) await through("named", x);
  await act("named", "orrin-cold-storage-halden", "nora", { type: "named" });
  const texts = (await reasons("named", "orrin-cold-storage-halden")).map((r) => r.text).join(" ");
  assert.match(texts, /Nora Pell marked this broker as the one the insured named/);
  assert.doesNotMatch(texts, /corrected/);
});

test("one answer about a red-flag word is enough, also when the checker asked in its own words", async () => {
  const id = "lanternhill-party-supply";
  const self = await through("once", id);
  const extra = { kind: "unclear" as const, fields: ["operations" as const], location: null, title: "Fireworks are mentioned without detail", detail: "The note mentions fireworks nights." };
  await store.saveState("once", { ...self.state, stage: "assistant", assignee: "nora", checker: { ...self.state.checker!, issues: [...self.state.checker!.issues, extra] } });
  const v = await view("once", id);
  assert.equal(v.open.length, 1);
  assert.equal(v.anchors.find((a) => a.label === "Business")!.asks, true, "it isn't under What fits while it's open");
  await act("once", id, "nora", { type: "settle", title: v.open[0].title, reason: "I called them. They only sell paper goods." });
  assert.deepEqual((await view("once", id)).open, []);
});

test("before the agents finish, the broker isn't told that a person has the files", async () => {
  const self = await load("soon", "tolland-furniture");
  await assert.rejects(actions.askPerson("soon", self, [self], "", defaults), /still going through your files/);
});

test("proof: a limit is shown by the sum, and a word by its own line", async () => {
  const { spotsFor } = await import("../lib/proof");
  const v = cases.viewOf(await through("proof", "lanternhill-party-supply"), await store.loadAll("proof"), people[0], defaults);
  assert.match(spotsFor("D1", v.facts, v.rules, v.submission.docs)[0].quote!, /fireworks nights/);
  const one = v.facts.find((f) => f.field === "total_value")!;
  const part = (location: string, n: number) => ({ ...one, field: "location_value" as const, location, value: `$${n}`, normalized: String(n), quote: `${location} ${n}` });
  const place = (location: string) => ({ ...one, field: "address" as const, location, value: `1 A St, ${location}, IN` });
  const facts = [{ ...one, normalized: "9000000", value: "$9,000,000" }, part("Gary", 5_000_000), part("Muncie", 6_000_000), place("Gary"), place("Muncie")];
  const spots = spotsFor("R1", facts, { ...v.rules!, total: 11_000_000 }, v.submission.docs);
  assert.deepEqual(spots.slice(0, 2).map((s) => s.label.match(/Gary|Muncie/)?.[0]), ["Muncie", "Gary"]);
});

test("the emails: each one stays, also after a decline and a second look", async () => {
  const { threadOf } = await import("../lib/thread");
  const id = "sparrowhawk-displays";
  const has = (await through("mail", id)).state.assignee!;
  await act("mail", id, has, { type: "decide", decision: "decline", reason: "Fireworks.", message: "We can't offer a quote." } as never);
  await actions.disagree("mail", await load("mail", id), await store.loadAll("mail"), "They only store the stands.", defaults);
  const bodies = threadOf(await load("mail", id)).map((m) => [m.from, m.who, m.body]);
  assert.deepEqual(bodies.slice(-2), [["desk", who(has).name, "We can't offer a quote."], ["broker", "Dev Marlin", "They only store the stands."]]);
});

test("someone with nothing left still has a next file: the ones that nobody has read", async () => {
  const { queueOf, unreadIn, waitingFor } = await import("../lib/queue");
  await through("onward", "delmar-print-works");
  const groups = queueOf(await store.loadAll("onward"), who("owen"), defaults);
  assert.deepEqual(waitingFor(groups), []);
  assert.equal(unreadIn(groups).length, 11);
  assert.ok(!groups.some((g) => g.key === "others"), "an unread file isn't with someone else");
});

test("a reply is recorded as the broker's, and only a file that waits for them takes one", async () => {
  const id = "lanternhill-party-supply";
  const self = await through("sent", id);
  await actions.addReply("sent", self, [self.submission.sampleReply!]);
  const now = await load("sent", id);
  const last = (await store.getEvents("sent", now.submission)).at(-1)!;
  assert.deepEqual([last.who, last.role, last.what], [`${now.submission.broker.name}, ${now.submission.broker.firm}`, "broker", "Sent a reply"]);
  assert.equal((last.detail as any).documents.length, 1);
  await assert.rejects(actions.addReply("sent", now, [self.submission.sampleReply!]), /isn't waiting for the broker/);
});

test("the demo panel: who has each file, what the broker can do, the newest email and the unread ones", async () => {
  const { demoOf } = await import("../lib/demo");
  const { threadOf } = await import("../lib/thread");
  const data = async (ws: string) => demoOf({ ws, all: await store.loadAll(ws), settings: defaults, team: people, log: [], approvals: [], person: people[0], waiting: (x: string) => (x === "owen" ? 2 : 0) }, false);
  const file = async (ws: string, id: string) => (await data(ws)).files.find((f) => f.id === id)!;

  const fresh = await data("demo");
  assert.deepEqual([fresh.live, fresh.closed, fresh.person, fresh.chief], [false, false, "nora", { id: "grant", name: "Grant Ellery" }]);
  assert.deepEqual(fresh.team.find((p) => p.id === "owen"), { id: "owen", name: "Owen Marsh", role: "underwriter", away: undefined, waiting: 2 });
  assert.equal(fresh.unread.length, fresh.files.length);
  assert.ok(fresh.files.every((f) => f.reading && !f.can && !f.holder && !f.last));

  await through("demo", "lanternhill-party-supply");
  const waits = await file("demo", "lanternhill-party-supply");
  assert.deepEqual([waits.can, waits.holder, waits.reading, waits.sampleReply], ["reply", null, false, true]);
  assert.match(waits.last!.body, /fireworks/);
  assert.equal((await data("demo")).unread.length, fresh.unread.length - 1);
  await actions.addReply("demo", await load("demo", waits.id), [(await load("demo", waits.id)).submission.sampleReply!]);
  const replied = await file("demo", waits.id);
  assert.deepEqual([replied.can, replied.sampleReply, replied.reading], [null, false, true]);

  const has = (await through("demo", "sparrowhawk-displays")).state.assignee!;
  assert.equal((await file("demo", "sparrowhawk-displays")).holder!.id, has);
  await act("demo", "sparrowhawk-displays", has, { type: "decide", decision: "decline", reason: "Fireworks.", message: "We can't offer a quote." });
  const declined = await file("demo", "sparrowhawk-displays");
  assert.deepEqual([declined.can, declined.holder, declined.last!.body], ["disagree", null, "We can't offer a quote."]);

  const self = await load("demo", "lanternhill-party-supply");
  const receipts = self.state.receipts!.map((r) => ({ ...r, seconds: 12 }));
  assert.equal(threadOf({ ...self, state: { ...self.state, receipts } }).find((m) => m.auto)!.seconds, 12);
});
