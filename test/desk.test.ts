import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { nextRole, staff, team } from "../config/client";
import { defaults } from "../config/guide";
import type { Held } from "../lib/policy-system";
import { stepNames } from "../lib/types";
import { everySample, expected, inbox } from "./samples";

// Work in a throwaway folder, against a stand-in for the model's API.
const root = process.cwd();
process.chdir(mkdtempSync(path.join(tmpdir(), "desk-")));
for (const k of ["ANTHROPIC_API_KEY", "AGENT_MODE", "KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"]) delete process.env[k];

const seen: any[] = [];
let answers: any[] = [];
const api = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    seen.push({ beta: req.headers["anthropic-beta"], body: JSON.parse(raw) });
    const r = answers.shift();
    res.writeHead(r.status ?? 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(r.body));
  });
});
const message = (stop_reason: string, content: unknown[]) => ({ body: { id: "msg_1", type: "message", role: "assistant", model: "stand-in", stop_reason, stop_sequence: null, content, usage: { input_tokens: 10, output_tokens: 5 } } });

let agents: typeof import("../lib/agents");
let store: typeof import("../lib/store");
let actions: typeof import("../lib/actions");
let viewOf: typeof import("../lib/case").viewOf;
before(async () => {
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  agents = await import("../lib/agents");
  store = await import("../lib/store");
  actions = await import("../lib/actions");
  viewOf = (await import("../lib/case")).viewOf;
});
after(() => api.close());

const people = staff(defaults);
const [nora, ben, owen, priya, ruth, hugh, grant] = people;
const prepare = async (self: Held, all: Held[]) => {
  for (const step of stepNames) self = { ...self, state: await agents.runStep(step, self, all, defaults) };
  return self;
};

for (const [key, want] of Object.entries(expected))
  test(`${key}: the agents and the guide check both lead to ${want.outcome}`, async () => {
    const all = everySample();
    let self = all.find((h) => h.submission.id === key.split("+")[0])!;
    if (key.endsWith("+reply")) self = { ...self, state: { ...self.state, replies: [self.submission.sampleReply!] } };
    self = await prepare(self, all);
    const view = viewOf(self, all, nora, defaults);
    assert.equal(self.state.triage!.recommendation, want.outcome);
    assert.equal(view.rules!.floor, want.guide ?? want.outcome);
    assert.deepEqual([...new Set(view.rules!.hits.map((h) => h.id))].sort(), want.rules);
    assert.deepEqual(self.state.reader!.facts.filter((f) => !f.found), [], "every quote is in its document");
  });

test("a quote that isn't in the document is flagged", async () => {
  const { checkQuotes } = await import("../lib/grounding");
  const { docs } = inbox()[0].submission;
  assert.equal(checkQuotes([{ field: "year_built", location: "Akron", value: "1950", normalized: "1950", doc: docs[0].id, quote: "Built in 1950" }], docs)[0].found, false);
});

test("files: a PDF and a spreadsheet are read, and bad files get a clear message", async () => {
  const { readFile } = await import("../lib/documents");
  const folder = path.join(root, "public/samples/delmar-print-works");
  const pdf = await readFile("application.pdf", readFileSync(path.join(folder, "application.pdf")), "a");
  assert.equal(pdf.kind, "application");
  assert.match(pdf.text, /Total insured value \| \$18,400,000/);
  const sheet = await readFile("locations-and-values.xlsx", readFileSync(path.join(folder, "locations-and-values.xlsx")), "b");
  assert.equal(sheet.kind, "schedule");
  assert.match(sheet.text, /Akron/);
  await assert.rejects(readFile("photo.png", new Uint8Array([1]), "c"), /scan or a photo/);
  await assert.rejects(readFile("broken.pdf", new TextEncoder().encode("not a pdf"), "d"), /couldn't be opened/);
});

test("live: the agent uses its tool, and a suggestion softer than the guide is caught", async () => {
  const { isSofter } = await import("../lib/rules");
  const all = inbox();
  let self = await prepare(all.find((h) => h.submission.id === "ridgeway-foods")!, all);
  process.env.ANTHROPIC_API_KEY = "test-key";
  answers = [
    message("tool_use", [{ type: "tool_use", id: "toolu_1", name: "read_appetite_guide", input: { group: "claims" } }]),
    message("end_turn", [{ type: "text", text: JSON.stringify({ recommendation: "quote", summary: "Looks fine.", reasons: [], flags: [], next: "Nothing." }) }]),
  ];
  self = { ...self, state: await agents.runStep("triage", self, all, defaults) };
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(seen.length, 2);
  assert.equal(seen[0].body.model, "claude-haiku-5-5");
  assert.equal(seen[0].body.fallbacks, undefined, "Haiku takes no spare model");
  assert.equal(seen[0].body.output_config.format.type, "json_schema");
  assert.match(JSON.stringify(seen[1].body.messages.at(-1)), /K1.*five years of claims history/);
  assert.equal(self.state.triage!.run.toolCalls.length, 1);
  assert.equal(isSofter(self.state.triage!.recommendation, viewOf(self, all, nora, defaults).rules!.floor), true);
});

test("live: a refused key gives a message a person can act on", async () => {
  process.env.ANTHROPIC_API_KEY = "bad";
  answers = [{ status: 401, body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } }];
  const all = inbox();
  await assert.rejects(agents.runStep("reader", all[0], all, defaults), /API key was refused/);
  delete process.env.ANTHROPIC_API_KEY;
});

test("live: when the credit or the limit is used up, a sample gets its saved answer and another file the real reason", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const all = inbox();
  const broke = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } } });
  const yes = async () => true;
  try {
    answers = [broke()];
    const state = await agents.runStepOrSaved("reader", all[0], all, defaults, yes);
    assert.equal(state.reader!.run.mode, "recorded");
    seen.length = 0;
    assert.equal((await agents.runStepOrSaved("reader", all[0], all, defaults, async () => false)).reader!.run.mode, "recorded");
    assert.equal(seen.length, 0, "past the limit nothing is sent");
    const own = { ...all[0], submission: { ...all[0].submission, id: "own", sample: false } };
    answers = [broke()];
    await assert.rejects(agents.runStepOrSaved("reader", own, all, defaults, yes), /out of credit/);
    await assert.rejects(agents.runStepOrSaved("reader", own, all, defaults, async () => false), /limit for today/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("live: an answer that breaks off is asked for once more", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const all = inbox();
  try {
    answers = [message("schema_enforcement_failed", [{ type: "text", text: "{\"fac" }]), message("end_turn", [{ type: "text", text: JSON.stringify({ facts: [] }) }])];
    assert.equal((await agents.runStep("reader", all[0], all, defaults)).reader!.run.mode, "live");
    answers = [message("max_tokens", []), message("max_tokens", [])];
    await assert.rejects(agents.runStep("reader", all[0], all, defaults), /Run it again/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

/** Loads a case fresh, as a request does, then makes one change. */
async function act(ws: string, id: string, who: (typeof people)[number], action: import("../lib/actions").Action) {
  const all = await store.loadAll(ws);
  // Which colleague in a role gets a file has tests of its own, so here the one who has it acts.
  who = people.find((p) => p.role === who.role && p.id === all.find((h) => h.submission.id === id)!.state.assignee) ?? who;
  await actions.act(ws, all.find((h) => h.submission.id === id)!, all, who, action, (await store.getSettings(ws)).settings);
  return (await store.loadAll(ws)).find((h) => h.submission.id === id)!;
}
async function run(ws: string, id: string) {
  const all = await store.loadAll(ws);
  const self = await prepare(all.find((h) => h.submission.id === id)!, all);
  await store.saveState(ws, self.state);
  await actions.handOn(ws, self, all, defaults, team, { hold: true });
}

test("a file above an underwriter's limit goes straight to the senior, and a quote needs a price and every building detail", async () => {
  const id = "delmar-print-works";
  await run("a", id);
  await assert.rejects(act("a", id, ruth, { type: "decide", decision: "decline", reason: "Not mine yet" }), /with Nora Pell now/);
  let self = await act("a", id, nora, { type: "pass" });
  assert.equal(self.state.stage, "senior");
  assert.deepEqual([self.state.policy!.submissionNumber, self.state.policy!.status], ["TCI-1041", "Draft"]);
  assert.deepEqual(self.state.policy!.errors, ["Akron: the year built is missing."]);
  await assert.rejects(act("a", id, ruth, { type: "decide", decision: "quote", reason: "Good buildings, one claim", premium: 64_000 }), /question is open. Still missing: year built for Akron/);
  await act("a", id, ruth, { type: "correct", field: "year_built", location: "Akron", value: "1994" });
  await assert.rejects(act("a", id, ruth, { type: "decide", decision: "quote", reason: "Good buildings, one claim" }), /yearly premium/);
  self = await act("a", id, ruth, { type: "decide", decision: "quote", reason: "Good buildings, one claim", premium: 64_000, deductible: 10_000 });
  assert.equal(self.state.final!.by, "Ruth Calder");
  assert.deepEqual([self.state.final!.quote!.premium, self.state.policy!.quoteNumber], [64_000, "TCI-1041-1"]);
  await assert.rejects(act("a", id, ruth, { type: "decide", decision: "decline", reason: "Changed my mind" }), /already decided/);
});

test("nobody can quote while a question is open, and a person can settle each kind", async () => {
  const quote = { type: "decide", decision: "quote", reason: "Good site, small claims", premium: 30_000 } as const;
  await run("q", "tolland-furniture");
  await act("q", "tolland-furniture", nora, { type: "correct", field: "sprinklers", location: "Ashland", value: "Yes" });
  let self = await act("q", "tolland-furniture", nora, { type: "pass" });
  assert.equal(self.state.stage, "underwriter");
  await assert.rejects(act("q", "tolland-furniture", owen, quote), /question is open. The documents disagree on the building value/);
  await act("q", "tolland-furniture", owen, { type: "correct", field: "building_value", location: null, value: "$4,500,000" });
  self = (await store.loadAll("q")).find((h) => h.submission.id === "tolland-furniture")!;
  const view = viewOf(self, await store.loadAll("q"), owen, defaults);
  assert.deepEqual([view.open, view.outcome, view.rules!.floor], [[], "quote", "quote"]);
  assert.equal((await act("q", "tolland-furniture", owen, quote)).state.stage, "closed");

  await run("q", "lakefront-self-storage");
  await act("q", "lakefront-self-storage", nora, { type: "pass" });
  await assert.rejects(act("q", "lakefront-self-storage", owen, quote), /more than 90 days old/);

  await run("q", "orrin-cold-storage-pike");
  await assert.rejects(act("q", "tolland-furniture", nora, { type: "named" }), /already decided/);
  self = await act("q", "orrin-cold-storage-pike", nora, { type: "named" });
  assert.deepEqual([viewOf(self, await store.loadAll("q"), nora, defaults).outcome, self.state.brokerNamed!.by], ["quote", "Nora Pell"]);
  await assert.rejects(act("q", "orrin-cold-storage-pike", nora, { type: "named" }), /No other broker/);
  await act("q", "orrin-cold-storage-pike", nora, { type: "pass" });
  assert.equal((await act("q", "orrin-cold-storage-pike", owen, quote)).state.final!.decision, "quote");
  assert.match(JSON.stringify(await store.getEvents("q", self.submission)), /the insured named Pike and Lowe/);
});

test("each open question shows the words that caused it", async () => {
  const { evidenceOf, gapOf, readingsOf } = await import("../lib/evidence");
  const all = inbox();
  const pick = async (id: string) => { const h = await prepare(all.find((x) => x.submission.id === id)!, all); return { docs: h.submission.docs, facts: viewOf(h, all, nora, defaults).facts }; };
  const t = await pick("tolland-furniture");
  const [note, row] = readingsOf(t.facts, "sprinklers", "Ashland").map((f) => evidenceOf(t.docs, f)!);
  assert.deepEqual(note.text, ["", "Both buildings are fully sprinklered and well kept.", ""]);
  assert.deepEqual(row.lines, [{ label: "Ashland", value: "built 1979, 36,000 sq ft" }, { label: "Sprinklers", value: "No", hit: true }]);
  const sum = readingsOf(t.facts, "building_value", null).map((f) => evidenceOf(t.docs, f)!)[1];
  assert.deepEqual(sum.lines!.map((l) => l.value), ["$2,600,000", "$1,900,000", "$4,500,000"]);
  const d = await pick("delmar-print-works");
  assert.deepEqual(gapOf(d.docs, "year_built", "Akron")!.lines!.at(-1), { label: "Year built", value: "Empty", hit: true });
});

test("the list puts each file under what this person has to do with it", async () => {
  const { queueOf, waitingFor } = await import("../lib/queue");
  for (const id of ["tolland-furniture", "sparrowhawk-displays", "copper-finch-distilling", "benning-hotels"]) await run("l", id);
  const groups = async (p: typeof nora) => queueOf(await store.loadAll("l"), p, defaults);
  const where = Object.fromEntries((await groups(nora)).map((g) => [g.key, g.rows.map((r) => r.id)]));
  assert.deepEqual([where.ask, where.pass, where.others, where.new.length], [["tolland-furniture"], ["benning-hotels"], ["sparrowhawk-displays", "copper-finch-distilling"], 8], "a colleague's files stand with everyone else's");
  assert.deepEqual((await groups(ben)).filter((g) => g.mine).map((g) => [g.key, g.rows.length]), [["new", 8], ["outside", 1]]);
  assert.deepEqual(waitingFor(await groups(owen)).map((r) => r.id), ["sparrowhawk-displays"]);
});

test("a referral goes to the next person whose authority covers it", () => {
  assert.equal(nextRole("underwriter", 1_000_000, defaults), "senior");
  assert.equal(nextRole("underwriter", 60_000_000, defaults), "chief");
  assert.equal(nextRole("chief", 60_000_000, defaults), undefined);
});

test("a file above $50 million goes straight to the Chief Underwriting Officer", async () => {
  const id = "benning-hotels";
  await run("c", id);
  await act("c", id, nora, { type: "pass" });
  const self = await act("c", id, grant, { type: "decide", decision: "quote", reason: "Good spread of modern hotels", premium: 210_000 });
  assert.equal(self.state.final!.by, "Grant Ellery");
});

test("a red flag skips the assistant, a person confirms the decline, and the broker can get a second look", async () => {
  const id = "sparrowhawk-displays";
  await run("d", id);
  let self = (await store.loadAll("d")).find((h) => h.submission.id === id)!;
  assert.deepEqual([self.state.stage, self.state.flagged, self.state.final], ["underwriter", true, undefined], "nothing is declined without a person");
  await assert.rejects(act("d", id, owen, { type: "decide", decision: "quote", reason: "Only a small one", premium: 900 }), /send this one higher/);
  self = await act("d", id, owen, { type: "decide", decision: "decline", reason: "We don't insure fireworks" });
  assert.match(self.state.final!.message!, /because the documents mention fireworks.*\n\nIf you think we've missed something/s);
  assert.equal(self.state.policy!.status, "Declined");
  await actions.disagree("d", self, await store.loadAll("d"), "They stopped selling fireworks last year", defaults);
  self = await find("d", id);
  const asked = (await store.getEvents("d", self.submission)).at(-1)!;
  assert.deepEqual([asked.who, asked.role, asked.what], [`${self.submission.broker.name}, ${self.submission.broker.firm}`, "broker", "Asked for a second look, sent to Ruth Calder"]);
  await assert.rejects(actions.disagree("d", self, await store.loadAll("d"), "Please look once more", defaults), /Only a declined submission/);
  assert.deepEqual([self.state.stage, self.state.final, self.state.dispute!.earlier.by], ["senior", undefined, "Owen Marsh"]);
  assert.deepEqual([self.state.policy!.status, viewOf(self, await store.loadAll("d"), ruth, defaults).confidence!.level], ["Draft", "read"]);
  self = await act("d", id, ruth, { type: "decide", decision: "decline", reason: "The stock list still has them" });
  assert.equal(self.state.final!.by, "Ruth Calder");
  assert.equal(store.recordIntact(await store.getEvents("d", self.submission)), true);
});

test("how closely to look: a red flag needs a glance, a decline that only the agent sees needs a full read", async () => {
  const levels: Record<string, string> = {};
  for (const id of ["coral-bay-boat-works", "copper-finch-distilling", "kessler-machine-shop", "tolland-furniture"]) {
    const all = inbox();
    const self = await prepare(all.find((h) => h.submission.id === id)!, all);
    levels[id] = viewOf(self, all, nora, defaults).confidence!.level;
  }
  assert.equal(levels["coral-bay-boat-works"], "quick");
  assert.equal(levels["copper-finch-distilling"], "read");
  assert.equal(levels["kessler-machine-shop"], "check", "a possible quote always needs a check");
});

test("the rules can change: a new red flag, a lower limit and a new state all count at once", async () => {
  const { Settings } = await import("../config/guide");
  const { versionOf } = await import("../lib/version");
  const look = async (id: string, change: Partial<typeof defaults>) => {
    const settings = Settings.parse({ ...defaults, ...change });
    const all = inbox();
    const self = await prepare(all.find((h) => h.submission.id === id)!, all);
    return viewOf(self, all, nora, settings);
  };
  assert.equal((await look("copper-finch-distilling", { redFlags: ["distilling"] })).confidence!.level, "check", "no agent has read the new word in its context yet");
  assert.equal((await look("kessler-machine-shop", { underwriterAuthority: 5_000_000 })).route!.person.name, "Ruth Calder");
  assert.equal((await look("coral-bay-boat-works", { states: ["OH", "FL"] })).rules!.floor, "quote");
  assert.notEqual(versionOf({ ...defaults, readAt: 60 }), versionOf(defaults), "a changed rule is a new version");
  assert.equal(Settings.safeParse({ ...defaults, seniorAuthority: 1 }).success, false);
  assert.equal(Settings.safeParse({ ...defaults, states: [] }).success, false);
});

test("plain code reads a spreadsheet with known columns, and leaves an unknown one to the agent", async () => {
  const { readSchedule } = await import("../lib/schedule");
  const doc = inbox().find((h) => h.submission.id === "delmar-print-works")!.submission.docs.find((d) => d.kind === "schedule")!;
  const facts = readSchedule(doc);
  assert.equal(facts.find((f) => f.location === "Dayton" && f.field === "area_sqft")!.normalized, "88000");
  assert.equal(facts.some((f) => f.location === "Akron" && f.field === "year_built"), false, "an empty cell is not a value");
  assert.deepEqual(readSchedule({ ...doc, text: "Premises list\nUnit A, Dayton, brick, about 80k feet" }), []);
});

/* ---------- found in review ---------- */

const find = async (ws: string, id: string) => (await store.loadAll(ws)).find((h) => h.submission.id === id)!;
const look = async (ws: string, id: string, who = nora, s = defaults) => viewOf(await find(ws, id), await store.loadAll(ws), who, s);
const reply = (text: string, n = 1) => ({ id: `reply-${n}`, kind: "reply" as const, fileName: "Email", text, sha256: `r${n}` });

test("a typed amount is read as a person means it, and nonsense is refused", async () => {
  const { readTyped, amount } = await import("../lib/facts");
  assert.deepEqual(["$62.2 million", "62,200,000", "4.5m", "36,000 sq ft", "about 5", "1,2", ""].map(amount), [62_200_000, 62_200_000, 4_500_000, 36_000, null, null, null]);
  assert.deepEqual(readTyped("total_value", "$62.2 million"), { value: "$62,200,000", normalized: "62200000" });
  assert.deepEqual(readTyped("claims_issued", "15 December 2026"), { value: "15 December 2026", normalized: "2026-12-15" });
  for (const [f, v] of [["total_value", "don't know"], ["year_built", "94"], ["sprinklers", "maybe"], ["claims_issued", "last month"]] as const) assert.equal(typeof readTyped(f, v), "string", v);
  await run("t", "kessler-machine-shop");
  const self = await act("t", "kessler-machine-shop", nora, { type: "correct", field: "total_value", location: null, value: "$62.2 million" });
  assert.equal(viewOf(self, await store.loadAll("t"), nora, defaults).route!.person.name, "Grant Ellery");
});

test("locations that add up to more than the stated total decide the limit", async () => {
  await run("s", "kessler-machine-shop");
  const [first] = (await import("../lib/facts")).locationsOf((await look("s", "kessler-machine-shop")).facts);
  await act("s", "kessler-machine-shop", nora, { type: "correct", field: "location_value", location: first, value: "12,000,000" });
  const v = await look("s", "kessler-machine-shop");
  assert.ok(v.totalValue >= 12_000_000);
  assert.equal(v.route!.person.name, "Ruth Calder");
});

test("a broker's reply settles a conflict and an old claims history, and stands next to a value typed before it", async () => {
  const { current } = await import("../lib/facts");
  const { checkRules } = await import("../lib/rules");
  const all = inbox();
  const facts = async (id: string) => (await prepare(all.find((h) => h.submission.id === id)!, all)).state.reader!.facts;
  const said = (field: any, location: string | null, value: string, normalized: string) => ({ field, location, value, normalized, doc: "reply-1", quote: value, found: true });
  const hits = (list: any[], id: string) => checkRules(list, all.find((h) => h.submission.id === id)!.submission.docs, [], "2026-12-31T06:00:00.000Z", defaults).hits.map((h) => h.id);
  const tolland = [...(await facts("tolland-furniture")), said("building_value", null, "$4,500,000", "4500000"), said("sprinklers", "Ashland", "Yes", "yes")];
  assert.deepEqual(hits(current(tolland, []), "tolland-furniture"), []);
  const lake = [...(await facts("lakefront-self-storage")), said("claims_issued", null, "12/20/2026", "2026-12-20")];
  assert.deepEqual(hits(current(lake, []), "lakefront-self-storage"), []);
  const typed = { field: "building_value" as const, location: null, value: "$5,400,000", normalized: "5400000", doc: "", quote: "", found: true, by: "Nora Pell", round: 0 };
  assert.deepEqual(hits(current(tolland, [typed]), "tolland-furniture"), ["K3"], "typed first, then the broker said something else");
  assert.deepEqual(hits(current(tolland, [{ ...typed, round: 1 }]), "tolland-furniture"), [], "typed after the reply");
});

test("a spreadsheet: a town called Allentown, two sites in one town, and cents", async () => {
  const { readSchedule } = await import("../lib/schedule");
  const text = ["Location | Address | Year built | Floor area, sq ft | Construction | Sprinklers | Building | Total", "Allentown | 1 Main St, Allentown, PA | 1999 | 10,000 | Masonry | Yes | 1,000,000 | 2,000,000.50", "Dayton | 9 Lake Rd, Dayton, OH | 2001 | 20,000 | Masonry | Yes | 1,000,000 | 2,000,000", "Dayton | 4 Hill St, Dayton, OH | unknown | 30,000 | Masonry | No | 1,000,000 | 2,000,000", ["Total", "", "", "", "", "", "3,000,001", "6,000,000"].join(" | ")].join("\n");
  const facts = readSchedule({ id: "schedule", kind: "schedule", fileName: "x.xlsx", text, sha256: "" });
  assert.deepEqual([...new Set(facts.map((f) => f.location))], ["Allentown", "Dayton, 9 Lake Rd", "Dayton, 4 Hill St", null]);
  assert.deepEqual(facts.filter((f) => f.field === "location_value").map((f) => f.normalized), ["2000001", "2000000", "2000000"]);
  assert.equal(facts.some((f) => f.location === "Dayton, 4 Hill St" && f.field === "year_built"), false, "a cell without a year counts as empty");
  assert.equal(facts.find((f) => f.field === "total_value")!.normalized, "6000000");
});

test("an underwriter can't quote business that the agents say isn't on the list", async () => {
  await run("u", "copper-finch-distilling");
  await act("u", "copper-finch-distilling", nora, { type: "pass" });
  await assert.rejects(act("u", "copper-finch-distilling", owen, { type: "decide", decision: "quote", reason: "Looks like a fine business", premium: 9_000 }), /exception, so refer it/);
});

test("two brokers: naming one blocks the other, and the insured can change their mind until one is quoted", async () => {
  const [h, p] = ["orrin-cold-storage-halden", "orrin-cold-storage-pike"];
  await run("n", h);
  await run("n", p);
  await act("n", h, nora, { type: "named" });
  assert.deepEqual([(await look("n", h)).open.length, (await look("n", p)).open.map((i) => i.kind)], [0, ["duplicate"]]);
  assert.equal((await look("n", p)).twins[0].named!.by, "Nora Pell");
  await act("n", p, nora, { type: "named" });
  assert.deepEqual([(await look("n", h)).open.map((i) => i.kind), (await look("n", p)).open.length], [["duplicate"], 0]);
  await act("n", p, nora, { type: "pass" });
  await act("n", p, owen, { type: "decide", decision: "quote", reason: "Modern cold storage, no claims", premium: 30_000 });
  await assert.rejects(act("n", h, nora, { type: "named" }), /already has a quote/);
});

test("a second look goes above the person who declined, and stays with the chief when nobody is", async () => {
  const { secondLook } = await import("../lib/advice");
  assert.deepEqual(["Owen Marsh", "Ruth Calder", "Grant Ellery"].map((by) => secondLook({ by }, 1_000_000, defaults, team)), ["senior", "chief", "chief"]);
  assert.equal(secondLook({ by: "Owen Marsh" }, 60_000_000, defaults, team), "chief");
  assert.equal(secondLook({ by: "Left Already", role: "senior" }, 1_000_000, defaults, team), "chief", "someone who has left keeps the role from then");
  assert.equal(secondLook({ by: "Left Already" }, 1_000_000, defaults, team), "chief", "an unknown role counts as the highest");
});

test("a red flag that a colleague questioned isn't confirmed in one press", async () => {
  await run("f", "sparrowhawk-displays");
  assert.equal((await look("f", "sparrowhawk-displays", owen)).flagged, true);
  await act("f", "sparrowhawk-displays", owen, { type: "decide", decision: "refer", reason: "They say they stopped selling them" });
  assert.equal((await look("f", "sparrowhawk-displays", ruth)).flagged, false);
});

test("the record says which rules applied and when a rule filled in the reason", async () => {
  const { flagReason } = await import("../lib/advice");
  const { versionOf } = await import("../lib/version");
  const { describe } = await import("../lib/record-text");
  await run("w", "sparrowhawk-displays");
  const self = await act("w", "sparrowhawk-displays", owen, { type: "decide", decision: "decline", reason: flagReason((await look("w", "sparrowhawk-displays")).rules) });
  const last = (await store.getEvents("w", self.submission)).at(-1)!;
  const lines = Object.fromEntries(describe(last));
  assert.equal(lines["Rules in force"], `Version ${versionOf(defaults)}`);
  assert.match(lines["Where the reason comes from"], /rule filled it in/);
  assert.equal(self.state.final!.filledIn, true);
});

test("a red-flag word is read in context, and only a reading of every line takes the flag away", async () => {
  const { readingOf, mentionsOf, keyOf } = await import("../lib/flags");
  const id = "kessler-machine-shop";
  await run("c", id);
  const now = await look("c", id);
  assert.deepEqual([now.outcome, now.rules!.floor, now.rules!.cleared.map((c) => c.word)], ["quote", "quote", ["fireworks", "explosives"]]);
  assert.ok(now.rules!.cleared.every((c) => c.why && c.lines.every((l) => /no fireworks or explosives/i.test(l.line))), "the reason and the line stay on the screen");
  assert.equal(now.confidence!.level, "check", "a person still checks it");
  assert.equal((await look("c", id, nora, { ...defaults, redFlags: [...defaults.redFlags, "cutting oil"] })).outcome, "decline", "a word the agent never read counts");
  const self = await find("c", id);
  const said = self.state.triage!;
  await store.saveState("c", { ...self.state, triage: { ...said, flags: said.flags.map((f) => ({ ...f, applies: "yes" as const })) } });
  assert.equal((await look("c", id)).rules!.floor, "decline", "a word the agent confirms counts");
  await store.saveState("c", { ...self.state, triage: { ...said, flags: [] } });
  assert.equal((await look("c", id)).rules!.floor, "decline", "a word the agent skipped counts");
  await store.saveState("c", { ...self.state, replies: [reply("They also store fireworks for a neighbour.")] });
  assert.equal((await look("c", id)).rules!.floor, "decline", "a line that came after the reading counts");
  const docs = [reply("No fireworks on site.\nFireworks are sold in July.")];
  const lines = mentionsOf([], docs, ["firework"]);
  const read = (flags: { word: string; applies: "yes" | "no" | "unclear"; why: string }[]) => readingOf("firework", lines, { flags, seen: lines.map(keyOf) });
  assert.equal(lines.length, 2);
  assert.equal(read([{ word: "firework", applies: "no", why: "None" }, { word: "“Fireworks”", applies: "yes", why: "Sold" }])!.applies, "yes", "the word as the document has it counts too");
  assert.equal(mentionsOf([], [reply("No lithium battery storage.\nWe recycle lithium\nbattery packs.")], ["lithium battery"]).length, 2, "a word that a PDF broke over two lines is found as well");
  assert.equal(read([{ word: "Firework", applies: "unclear", why: "?" }, { word: "firework", applies: "no", why: "None" }])!.applies, "unclear", "not sure beats no");
  assert.equal(readingOf("firework", lines, { flags: [{ word: "firework", applies: false, why: "None" }] as never, seen: lines.map(keyOf) })!.applies, "no", "an answer from before the third choice still reads");
  assert.equal(read([{ word: "Firework", applies: "unclear", why: "?" }, { word: "firework", applies: "yes", why: "Sold" }])!.applies, "yes", "the stricter of two answers wins");
});

test("a saved answer never clears a red-flag word that a person typed", async () => {
  const id = "kessler-machine-shop";
  await run("t", id);
  await act("t", id, nora, { type: "correct", field: "operations", location: null, value: "Machine shop. Also stores fireworks in summer" } as never);
  assert.equal((await look("t", id)).rules!.floor, "decline");
  const all = await store.loadAll("t");
  await store.saveState("t", await agents.runStep("triage", all.find((h) => h.submission.id === id)!, all, defaults));
  assert.equal((await look("t", id)).rules!.floor, "decline");
});

test("a red-flag word that no agent has read can't be confirmed in one press", async () => {
  const id = "sparrowhawk-displays";
  await run("u", id);
  assert.equal((await look("u", id, owen)).flagged, true);
  const now = await look("u", id, owen, { ...defaults, redFlags: ["packing"] });
  assert.deepEqual([now.flagged, now.outcome, now.confidence!.level], [false, "decline", "check"]);
  assert.match(now.confidence!.reasons.map((r) => r.text).join(" "), /No agent has read “packing”/);
});

test("a file leaves the one-press list when a value changes, and one rule word never answers for another", async () => {
  const id = "sparrowhawk-displays";
  await run("v", id);
  await act("v", id, owen, { type: "correct", field: "revenue", location: null, value: "9,000,000" });
  assert.equal((await look("v", id, owen)).flagged, false);
  const { readingOf, mentionsOf, keyOf } = await import("../lib/flags");
  const { queueOf } = await import("../lib/queue");
  const words = ["fire", "firework"];
  const all = mentionsOf([], [reply("No fireworks on site.\nThe troupe performs with open fire.")], words);
  const read = { flags: [{ word: "fireworks", applies: "no" as const, why: "None on site" }], seen: all.map(keyOf) };
  const of = (w: string) => readingOf(w, all.filter((m) => m.word === w), read, words)?.applies;
  assert.deepEqual([of("firework"), of("fire")], ["no", undefined]);
  const self = await find("v", id);
  await store.saveState("v", { ...self.state, triage: undefined });
  const row = queueOf(await store.loadAll("v"), owen, defaults).flatMap((g) => g.rows).find((r) => r.id === id)!;
  assert.match(row.why, /^The agents haven't finished\. .*red flag/);
});

test("two changes to the rules at the same moment both stay", async () => {
  await Promise.all(["a", "b", "c", "d"].map((who) => store.changeSettings("y", async (now) => store.saveSettings("y", { ...now, log: [{ at: who, who, version: "", changes: [] }, ...now.log] }))));
  assert.equal((await store.getSettings("y")).log.length, 4);
  const { describeChanges } = await import("../lib/settings-text");
  assert.deepEqual(describeChanges(defaults, { ...defaults, states: [...defaults.states].reverse() }), [], "order isn't a change");
  assert.deepEqual(describeChanges(defaults, { ...defaults, redFlags: [...defaults.redFlags.slice(1), "distilling"] }), ["Red-flag words: added distilling, removed firework"]);
});

test("every prepared file shows a reason and how sure the suggestion is, to everyone", async () => {
  const { queueOf } = await import("../lib/queue");
  for (const h of inbox()) await run("e", h.submission.id);
  await act("e", "sparrowhawk-displays", owen, { type: "decide", decision: "decline", reason: "Fireworks" });
  const all = await store.loadAll("e");
  for (const who of people) {
    const rows = queueOf(all, who, defaults).flatMap((g) => g.rows);
    assert.equal(rows.length, all.length);
    assert.deepEqual(rows.filter((r) => !r.why.trim() || !/^\d+% sure$/.test(r.sure)).map((r) => r.id), []);
  }
  for (const h of all) assert.ok(viewOf(h, all, nora, defaults).confidence!.reasons.length, `${h.submission.id} says why`);
});

test("the record keeps how sure the suggestion was, with the reasons", async () => {
  const { describe } = await import("../lib/record-text");
  const id = "kessler-machine-shop";
  await run("k", id);
  await act("k", id, nora, { type: "pass" } as never);
  const self = await act("k", id, owen, { type: "decide", decision: "decline", reason: "Not for us this year" });
  assert.deepEqual([self.state.final!.suggested!.outcome, typeof self.state.final!.suggested!.sure], ["quote", "number"]);
  assert.match(JSON.stringify((await store.getEvents("k", self.submission)).map((e) => describe(e))), /"How sure","\d+%\. /);
});

test("a decided file says what the agents suggested, apart from what a person changed", async () => {
  const id = "tolland-furniture";
  await run("z", id);
  await act("z", id, nora, { type: "correct", field: "sprinklers", location: "Ashland", value: "Yes" });
  await act("z", id, nora, { type: "correct", field: "building_value", location: null, value: "$4,500,000" });
  assert.equal((await look("z", id)).outcome, "quote");
  await act("z", id, nora, { type: "pass" });
  const self = await act("z", id, owen, { type: "decide", decision: "quote", reason: "Fine now", premium: 9000 });
  assert.deepEqual([self.state.final!.suggested!.outcome, self.state.final!.suggested!.now], ["ask", "quote"]);
});

test("a changed rule moves a prepared file with a new red flag to an underwriter", async () => {
  await run("r", "kessler-machine-shop");
  const s = { ...defaults, redFlags: [...defaults.redFlags, "machine"] };
  await actions.routeNewFlags("r", await store.loadAll("r"), s);
  const self = await find("r", "kessler-machine-shop");
  assert.deepEqual([self.state.stage, (await look("r", "kessler-machine-shop", owen, s)).outcome], ["underwriter", "decline"]);
  assert.match(JSON.stringify(await store.getEvents("r", self.submission)), /A changed rule sent it to Owen Marsh/);
});

test("lines written at the same moment all stay in the record, and one run at a time holds a file", async () => {
  const { submission } = inbox()[0];
  await Promise.all(Array.from({ length: 8 }, (_, i) => store.addEvent("x", submission, { who: "Nora Pell", role: "underwriting assistant", what: `Line ${i}`, detail: null })));
  const events = await store.getEvents("x", submission);
  assert.deepEqual([events.length, store.recordIntact(events)], [9, true]);
  assert.deepEqual([await store.claimRun("x", "a"), await store.claimRun("x", "a")], [true, false]);
});

test("a quote that is in the document but doesn't hold the value is flagged", async () => {
  const { checkQuotes } = await import("../lib/grounding");
  const docs = [{ ...reply("Total insured value | $8,000,000\nCover starts | 03/01/2027"), id: "a" }];
  const check = (field: any, normalized: string, quote: string) => checkQuotes([{ field, location: null, value: normalized, normalized, doc: "a", quote }], docs)[0].found;
  assert.deepEqual([check("total_value", "8000000", "Total insured value | $8,000,000"), check("total_value", "9000000", "Total insured value | $8,000,000"), check("start_date", "2027-03-01", "Cover starts | 03/01/2027"), check("start_date", "2027-04-01", "Cover starts | 03/01/2027")], [true, false, true, false]);
});

test("a changed instruction, guide or model needs a new line in config/releases.ts", async () => {
  const { release, version } = await import("../lib/version");
  assert.ok(release, `Version ${version} is not on the list. Run npm run agents, then add it.`);
});

/* ---------- found in the second review ---------- */

const quote = { type: "decide", decision: "quote", reason: "Good site, small claims", premium: 30_000 } as const;
/** Gives a prepared file a question that only the checker raised. */
async function ask(ws: string, id: string, issue: Partial<import("../lib/types").Issue>) {
  await run(ws, id);
  const { state } = await find(ws, id);
  await store.saveState(ws, { ...state, checker: { ...state.checker!, issues: [{ kind: "unclear", fields: [], location: null, title: "The note is vague", detail: "It says a few machines.", ...issue }] }, triage: { ...state.triage!, recommendation: "ask" } });
}

test("a question that only the checker raised blocks a quote until someone settles it with a reason", async () => {
  const id = "kessler-machine-shop";
  await ask("g", id, {});
  await act("g", id, nora, { type: "correct", field: "start_date", location: null, value: "1 March 2027" });
  assert.equal((await look("g", id)).outcome, "ask", "another correction doesn't settle it");
  await act("g", id, nora, { type: "pass" });
  await assert.rejects(act("g", id, owen, quote), /question is open. The note is vague/);
  await assert.rejects(act("g", id, owen, { type: "settle", title: "Something else", reason: "The broker called" }), /already settled/);
  const self = await act("g", id, owen, { type: "settle", title: "The note is vague", reason: "The broker called: twelve machines" });
  const v = viewOf(self, await store.loadAll("g"), owen, defaults);
  assert.deepEqual([v.open, v.outcome], [[], "quote"]);
  assert.match(JSON.stringify(await store.getEvents("g", self.submission)), /twelve machines/);
  assert.equal((await act("g", id, owen, quote)).state.stage, "closed");
});

test("a question that the rules need can't be settled with a reason", async () => {
  await run("g2", "tolland-furniture");
  const [first] = (await look("g2", "tolland-furniture")).open;
  await assert.rejects(act("g2", "tolland-furniture", nora, { type: "settle", title: first.title, reason: "I just know it" }), /rules need this answer/);
});

test("a question about every building closes when each town has an answer", async () => {
  const id = "tolland-furniture";
  await ask("g3", id, { kind: "conflict", fields: ["construction"], title: "Two building types for both sites" });
  const towns = (await import("../lib/facts")).locationsOf((await look("g3", id)).facts);
  assert.equal(towns.length, 2);
  const open = async () => (await look("g3", id)).open.some((i) => i.fields.includes("construction"));
  await act("g3", id, nora, { type: "correct", field: "construction", location: towns[0], value: "Masonry" });
  assert.equal(await open(), true);
  await act("g3", id, nora, { type: "correct", field: "construction", location: towns[1], value: "Masonry" });
  assert.equal(await open(), false);
});

test("nobody can quote while the agents run again, and an assistant can't decide", async () => {
  const id = "copper-finch-distilling";
  await run("h", id);
  await assert.rejects(act("h", id, nora, { type: "decide", decision: "decline", reason: "Not one of ours at all" }), /An underwriter decides/);
  await act("h", id, nora, { type: "pass" });
  await store.saveState("h", { ...(await find("h", id)).state, triage: undefined });
  await assert.rejects(act("h", id, owen, quote), /haven't finished/);
});

test("a red flag skips the assistant even when the agent didn't suggest a decline, but not twice", async () => {
  const id = "tolland-furniture";
  const s = { ...defaults, redFlags: [...defaults.redFlags, "furniture"] };
  const all = await store.loadAll("i");
  const self = await prepare(all.find((h) => h.submission.id === id)!, all);
  await store.saveState("i", self.state);
  assert.deepEqual([(await actions.handOn("i", self, all, s)).stage, (await find("i", id)).state.flagged], ["underwriter", false]);
  const back = await act("i", id, owen, { type: "decide", decision: "return", reason: "Ask what else they make" });
  assert.equal((await actions.handOn("i", back, await store.loadAll("i"), s)).stage, "assistant");
});

test("a spreadsheet: words that stand for an empty cell, a long name for the total, and a PDF that code leaves alone", async () => {
  const { readSchedule } = await import("../lib/schedule");
  const head = "Location | Address | Year built | Floor area, sq ft | Construction | Sprinklers | Building | Total";
  const text = [head, "Dayton | 9 Lake Rd, Dayton, OH | 2001 | 60,000 SF | TBC | Not known | 1,000,000 | USD 4,000,000", "Erie | 1 Main St, Erie, PA | 1990 | 20,000 | Masonry | Yes, wet pipe | 1,000,000 | 2,000,000", "Lima | 2 Main St, Lima, OH | 1990 | 20,000 | Masonry | Partly | 1,000,000 | n/a", ["Total insured value (3 locations)", "", "", "", "", "", "3,000,000", "6,000,000"].join(" | ")].join("\n");
  const doc = { id: "schedule", kind: "schedule" as const, fileName: "x.xlsx", text, sha256: "" };
  const facts = readSchedule(doc);
  const has = (l: string, f: string) => facts.find((x) => x.location === l && x.field === f)?.normalized;
  assert.deepEqual([has("Dayton", "construction"), has("Dayton", "sprinklers"), has("Dayton", "area_sqft"), has("Dayton", "location_value"), has("Erie", "sprinklers"), has("Lima", "sprinklers"), has("Lima", "location_value")], [undefined, undefined, "60000", "4000000", "yes", undefined, undefined]);
  assert.deepEqual([...new Set(facts.map((f) => f.location))], ["Dayton", "Erie", "Lima", null]);
  assert.equal(facts.find((f) => f.field === "total_value")!.normalized, "6000000");
  assert.deepEqual(readSchedule({ ...doc, fileName: "schedule.pdf" }), []);
});

test("a .csv reads like a spreadsheet", async () => {
  const { readFile } = await import("../lib/documents");
  const { readSchedule } = await import("../lib/schedule");
  const raw = '\uFEFFLocation,Address,Year built,Floor area,Construction,Sprinklers,Building,Total\r\nDayton,"9 Lake Rd, Dayton, OH",1996,30000,"Masonry, ""old"" part",Yes,3000000,"4,000,000"\r\n';
  const doc = await readFile("locations and values.csv", new TextEncoder().encode(raw), "c");
  assert.match(doc.text, /^Location \| Address.*\nDayton \| 9 Lake Rd, Dayton, OH \| 1996 \| 30000 \| Masonry, "old" part \| Yes/);
  assert.equal(readSchedule(doc).find((f) => f.field === "location_value")!.normalized, "4000000");
});

test("addresses: the state in any usual form, and the same street in another town", async () => {
  const { stateOf } = await import("../lib/facts");
  assert.deepEqual(["Dayton, OH 45402, US", "1 Bay St, Miami, Florida", "Tampa FL 33601", "3 Hill Rd, Erie, pa", "12 Lake Rd", "5 West Virginia Ave, Dayton, OH", "Unit 4, Parkersburg, West Virginia", "9 Mill Ln, somewhere in"].map(stateOf), ["OH", "FL", "FL", "PA", null, "OH", "WV", null]);
  const { searchSubmissions } = await import("../lib/policy-system");
  const { submission, state } = inbox()[0];
  const held = (address: string): Held => ({ submission, state: { ...state, corrections: [{ field: "address", location: "x", value: address, normalized: address, doc: "", quote: "", found: true, by: "Nora Pell" }] } });
  const same = (a: string, b: string) => searchSubmissions([held(a)], { name: "", address: b }, "other").length === 1;
  assert.deepEqual([same("100 Main St, Dayton, OH", "100 Main Street, Toledo, OH"), same("100 Main St, Dayton, OH 45402", "100 Main Street, Dayton, Ohio 45402"), same("100 Main St", "100 Main Street, Toledo, OH"), same("100 Main St, Suite 4, Dayton, OH", "100 Main St, Dayton, OH 45402")], [false, true, true, true]);
});

test("a date that doesn't exist is refused", async () => {
  const { readTyped } = await import("../lib/facts");
  assert.equal(typeof readTyped("claims_issued", "2026-13-05"), "string");
});

test("the message: a question can be taken out and come back, and the numbers stay right", async () => {
  const { putIn, startMail, takeOut } = await import("../lib/mail");
  const start = startMail("Hi Grace,\n\nTwo questions.\n\n1. Is Ashland sprinklered?\n\n2. Which total is right?\n\nThank you,\nUnderwriting", ["a", "b"]);
  const one = takeOut(start, "a");
  assert.match(one.body, /questions\.\n\nWhich total is right\?\n\nThank/);
  const none = takeOut(one, "b");
  assert.equal(none.body, "Hi Grace,\n\nTwo questions.\n\nThank you,\nUnderwriting");
  const again = putIn(none, "b", none.cut.b, ["a", "b"]);
  assert.equal(again.body, one.body);
  assert.deepEqual(putIn(again, "a", again.cut.a, ["a", "b"]), start);
  const more = putIn(start, "c", "Could you send the claims history?", ["a", "b"]);
  assert.match(more.body, /2\. Which total is right\?\n\n3\. Could you send the claims history\?\n\nThank/);
  assert.equal(takeOut({ ...start, body: "I wrote my own." }, "a").body, "I wrote my own.", "a question that can't be found is left alone");
});

test("a value typed before the broker's reply doesn't stop the saved answers, and they name no version", async () => {
  const id = "ridgeway-foods";
  await run("k", id);
  await act("k", id, nora, { type: "correct", field: "revenue", location: null, value: "9,000,000" });
  let self = await act("k", id, nora, { type: "ask", subject: "Claims history", body: "Could you send the claims history, please?" });
  await actions.addReply("k", self, [self.submission.sampleReply!]);
  await run("k", id);
  self = await find("k", id);
  const v = await look("k", id);
  assert.deepEqual([v.outcome, self.state.stale, self.state.triage!.run.version, v.facts.find((f) => f.field === "revenue" && f.by)!.value], ["quote", true, "", "$9,000,000"]);
});

test("one press skips a file that is already decided", async () => {
  await run("m", "sparrowhawk-displays");
  await act("m", "sparrowhawk-displays", owen, { type: "decide", decision: "decline", reason: "We don't insure fireworks" });
  assert.equal((await look("m", "sparrowhawk-displays", owen)).flagged, false);
});

/* ---------- found in the third review ---------- */

test("addresses: words after the ZIP code don't hide the state, and a street isn't one", async () => {
  const { stateOf, readTyped } = await import("../lib/facts");
  const florida = ["88 Harbor Blvd, Tampa, FL 33602 (leased)", "1 Bay St, Miami, FL 33101 - Building B", "1 Bay St, Miami, FL 33101, Miami-Dade County", "1 Bay St, Miami, FL 33101, U.S.A", "1 Bay St, Miami, FL 33101, Suite NE", "88 Harbor Blvd, Tampa FL", "88 Harbor Blvd, Tampa, Florida (leased)", "88 Harbor Blvd, Tampa, FL (leased)", "Tampa, FL, 33602", "Florida"];
  assert.deepEqual(florida.map(stateOf), florida.map(() => "FL"));
  assert.deepEqual(["2500 Walker Ave NE", "2500 Walker Ave NE, 49504", "1200 OAK CT", "1200 W Washington", "100 Main St, Kansas City", "4 Hill St, in the rear"].map(stateOf), [null, null, null, null, null, null]);
  assert.deepEqual(["2500 Walker Ave NE, Grand Rapids, MI 49504", "100 Main St, Delaware, OH 43015 (leased)", "1 K St, Washington, D.C. 20001", "1 K St, Washington, DC 20001"].map(stateOf), ["MI", "OH", "DC", "DC"]);
  assert.match(String(readTyped("address", "9 Lake Rd, Dayton")), /with its state/);
});

test("a building outside the listed states can't be quoted, and an address without a state is a question", async () => {
  const id = "kessler-machine-shop";
  await run("n", id);
  await act("n", id, nora, { type: "correct", field: "address", location: "Dayton", value: "88 Harbor Blvd, Tampa, FL 33602 (leased)" });
  assert.equal((await look("n", id)).rules!.floor, "decline");
  await act("n", id, nora, { type: "undo", field: "address", location: "Dayton" });
  const { state } = await find("n", id);
  await store.saveState("n", { ...state, reader: { ...state.reader!, facts: state.reader!.facts.map((f) => (f.field === "address" ? { ...f, value: "9 Lake Rd, Dayton", normalized: "9 lake rd, dayton" } : f)) } });
  const v = await look("n", id);
  assert.deepEqual([v.outcome, v.open.map((i) => i.title)], ["ask", ["Missing: full address with the state for Dayton"]]);
  await act("n", id, nora, { type: "correct", field: "address", location: "Dayton", value: "9 Lake Rd, Dayton, OH" });
  assert.equal((await look("n", id)).outcome, "quote");
});

test("a question about two missing facts stays open until both have an answer", async () => {
  const id = "kessler-machine-shop";
  await ask("o", id, { kind: "missing", fields: ["revenue", "liability_limit"], title: "Revenue and liability limit missing" });
  const { state } = await find("o", id);
  await store.saveState("o", { ...state, reader: { ...state.reader!, facts: state.reader!.facts.filter((f) => f.field !== "revenue" && f.field !== "liability_limit") } });
  const { toType } = await import("../lib/advice");
  const left = async () => { const v = await look("o", id); return v.open.flatMap((i) => toType(i, v.state, v.rules!)).map((t) => t.field); };
  assert.deepEqual(await left(), ["revenue", "liability_limit"]);
  await act("o", id, nora, { type: "correct", field: "revenue", location: null, value: "4,000,000" });
  assert.deepEqual([(await look("o", id)).outcome, await left()], ["ask", ["liability_limit"]]);
  await act("o", id, nora, { type: "correct", field: "liability_limit", location: null, value: "1,000,000" });
  assert.equal((await look("o", id)).outcome, "quote");
});

test("a question finds its building however the agent spells the place, and never makes up another", async () => {
  const { targetsOf } = await import("../lib/advice");
  const { state } = inbox()[0];
  const sites = ["Dayton, 9 Lake Rd", "Dayton, 4 Hill St", "Ada", "Erie"];
  const facts = sites.map((location) => ({ field: "area_sqft" as const, location, value: "1", normalized: "1", doc: "a", quote: "1", found: true }));
  const about = (location: string | null) => targetsOf({ kind: "missing", fields: ["year_built"], location, title: "x", detail: "" }, { ...state, reader: { facts, run: {} as any } }).map((t) => sites.indexOf(t.location!));
  assert.deepEqual([about("dayton, 4 hill st"), about("4 Hill St, Dayton"), about("4 Hill St"), about("Dayton"), about("Erie and Ada"), about("Canada"), about(null)], [[1], [1], [1], [0, 1], [2, 3], [0, 1, 2, 3], [0, 1, 2, 3]]);
});

test("a schedule with the town, state and ZIP code in their own columns", async () => {
  const { readSchedule } = await import("../lib/schedule");
  const head = "Location | Address | City | State | Zip | Year built | Floor area | Construction | Sprinklers | Total";
  const text = [head, "1 | 2500 Walker Ave NE | Grand Rapids | MI | 49,504 | 1990 | 20,000 | Masonry | Yes | 2,000,000", "2 | 88 Harbor Blvd | Tampa | FL | 33602 | 1990 | 20,000 | Masonry | Yes | 2,000,000", ["Total", "", "", "", "", "", "", "", "", "4,000,000"].join(" | ")].join("\n");
  const doc = { id: "s", kind: "schedule" as const, fileName: "x.csv", text, sha256: "" };
  const facts = readSchedule(doc);
  assert.deepEqual(facts.filter((f) => f.field === "address").map((f) => [f.location, f.value]), [["Grand Rapids", "2500 Walker Ave NE, Grand Rapids, MI 49504"], ["Tampa", "88 Harbor Blvd, Tampa, FL 33602"]]);
  assert.equal(facts.find((f) => f.field === "total_value")!.normalized, "4000000");
  assert.deepEqual(readSchedule({ ...doc, text: text.replace("| State |", "| State/Province |") }), [], "a state it can't place goes to the reader agent");
  const { searchSubmissions } = await import("../lib/policy-system");
  const held = { submission: { ...inbox()[0].submission, docs: [{ ...doc, text: text.replaceAll("Grand Rapids", "Ft. Wayne") }] }, state: inbox()[0].state };
  assert.deepEqual(["2500 Walker Avenue NE, Fort Wayne, MI", "2500 Walker Avenue NE, Lansing, MI"].map((address) => searchSubmissions([held], { name: "", address }, "other").length), [1, 0]);
});

test("the message: a question is found by its words, not by its number", async () => {
  const { forget, isIn, startMail, takeOut } = await import("../lib/mail");
  const start = startMail("Hi Grace,\n\n1. Is Ashland sprinklered?\n\n2. Which total is right?\n\nThank you", ["a", "b"]);
  const edited = { ...start, body: "Hi Grace,\n\n1. Which total is right?\n\nThank you" };
  assert.deepEqual([isIn(edited, "a"), takeOut(edited, "a").body, forget(edited, "a").asks], [false, edited.body, ["b"]]);
  const one = startMail("Hi Marta,\n\nWhen was it built?\n\nThank you", ["a"]);
  assert.equal(takeOut({ ...one, body: one.body.replace("Marta,", "Marta, how are you?") }, "a").body, "Hi Marta, how are you?\n\nThank you");
  assert.deepEqual(startMail("1. One?\n\n2. Two?", ["a", "b", "c"]).words, {}, "nobody can tell which question is which");
});

test("a question for the broker fits what is open", async () => {
  const { askBroker } = await import("../lib/advice");
  const asks = (kind: any, fields: any[], location: string | null = null) => askBroker({ kind, fields, location, title: "", detail: "" }, defaults);
  assert.deepEqual([asks("missing", ["claims_issued", "claims_count"]), asks("conflict", ["claims_count"]), asks("unclear", ["operations"]), asks("conflict", ["year_built"], "Akron")], ["Could you send five years of claims history, issued in the last 90 days?", "We have two different answers on the number of claims in the last five years. Which one is right?", "Could you tell us exactly what the business does?", "We have two different answers on the year built for Akron. Which one is right?"]);
});

test("live: a reached spend limit says so, and doesn't ask anyone to try again", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const all = inbox();
  try {
    answers = [{ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "You have reached your specified API usage limits. You will regain access on 2027-02-01 at 00:00 UTC." } } }];
    await assert.rejects(agents.runStep("reader", all[0], all, defaults), /reached its spend limit/);
    const cap = { status: 429, body: { type: "error", error: { type: "rate_limit_error", message: "Monthly limit", details: { error_code: "enforced_spend_limit_reached" } } } };
    answers = [cap, cap, cap];
    await assert.rejects(agents.runStep("reader", all[0], all, defaults), /reached its spend limit/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("the record: every change is in it, an edit or a removal shows, and workspaces stay apart", async () => {
  const sub = inbox().find((h) => h.submission.id === "delmar-print-works")!.submission;
  const events = await store.getEvents("a", sub);
  assert.deepEqual(events.map((e) => e.what), ["Sent the submission", "Given to Nora Pell", "Passed to Ruth Calder", "Corrected year built for Akron", "Decided: quote"]);
  assert.equal(store.recordIntact(events), true);
  assert.equal(store.recordIntact(events.map((e, i) => (i === 3 ? { ...e, who: "Someone else" } : e))), false);
  assert.equal(store.recordIntact(events.filter((_, i) => i !== 3)), false);
  assert.equal((await store.getState("b", sub.id)).stage, "arrived");
  await store.resetWorkspace("a");
  assert.equal((await store.getState("a", sub.id)).stage, "arrived");
});

test("a red-flag card shows the line with the word, not just what the broker says they do", async () => {
  const all = inbox();
  const self = await prepare(all.find((h) => h.submission.id === "sparrowhawk-displays")!, all);
  // The reader gives the vague covering note last, as it did in a live run.
  const facts = self.state.reader!.facts;
  const vague = { ...facts.find((f) => f.field === "operations")!, doc: "note", value: "outdoor events", normalized: "outdoor events", quote: "outdoor events" };
  const view = viewOf({ ...self, state: { ...self.state, reader: { ...self.state.reader!, facts: [...facts, vague] } } }, all, nora, defaults);
  const card = view.anchors.find((a) => a.label === "Business")!;
  assert.match(card.note, /fireworks/);
  assert.equal(card.said!.doc, "application");
  assert.match(card.said!.line, /fireworks/);
});

test("a saved quote goes to the broker, with the price and the deductible that a person typed", async () => {
  const { threadOf } = await import("../lib/thread");
  const { describe } = await import("../lib/record-text");
  const id = "kessler-machine-shop";
  for (const [ws, deductible] of [["of1", 5_000], ["of2", null]] as const) {
    await run(ws, id);
    await act(ws, id, nora, { type: "pass" });
    const self = await act(ws, id, owen, { ...quote, premium: 14_200, deductible });
    const last = threadOf(self).at(-1)!;
    assert.deepEqual([last.from, last.who, last.body], ["desk", self.state.final!.by, self.state.final!.message]);
    assert.match(last.body, new RegExp(`\\nYearly premium: \\$14,200\\n${deductible ? "Deductible: \\$5,000\\n" : ""}Cover: `));
    assert.equal(last.body.includes("Deductible"), deductible !== null);
    assert.ok(last.body.includes(`\nKind regards,\n${last.who}\n`));
    assert.equal(Object.fromEntries(describe((await store.getEvents(ws, self.submission)).at(-1)!))["Message to the broker"], last.body);
  }
});

test("an edited message with a quote is kept as written, and one with another premium is refused", async () => {
  const id = "kessler-machine-shop";
  await run("of3", id);
  await act("of3", id, nora, { type: "pass" });
  const offer = { ...quote, premium: 14_200 };
  for (const message of ["We can offer a quote.", "It is $14,2000 a year.", "It is $14,200,000 a year.", "It is $14,200.75 a year."])
    await assert.rejects(act("of3", id, owen, { ...offer, message }), /another premium\. It has to say \$14,200\./);
  await assert.rejects(act("of3", id, owen, { ...offer, deductible: 5_000, message: "We can do this for $14,200." }), /leaves out the deductible\. It has to say \$5,000\./);
  const message = "Hi Sam, we can do this for $14,200.";
  const self = await act("of3", id, owen, { ...offer, message });
  assert.deepEqual([self.state.final!.message, self.state.letters!.at(-1)!.body], [message, message]);
});
