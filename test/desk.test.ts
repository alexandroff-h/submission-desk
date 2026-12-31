import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { nextUp, people } from "../config/client";
import { defaults } from "../config/guide";
import type { Held } from "../lib/policy-system";
import { stepNames } from "../lib/types";
import { expected, inbox } from "./samples";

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

const [nora, owen, ruth, grant] = people;
const prepare = async (self: Held, all: Held[]) => {
  for (const step of stepNames) self = { ...self, state: await agents.runStep(step, self, all, defaults) };
  return self;
};

for (const [key, want] of Object.entries(expected))
  test(`${key}: the agents and the guide check both lead to ${want.outcome}`, async () => {
    const all = inbox();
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
  await assert.rejects(readFile("photo.png", new Uint8Array([1]), "c"), /use a PDF/);
  await assert.rejects(readFile("broken.pdf", new TextEncoder().encode("not a pdf"), "d"), /couldn't be opened/);
});

test("live: the agent uses its tool, and a suggestion softer than the guide is caught", async () => {
  const { isSofter } = await import("../lib/rules");
  const all = inbox();
  let self = await prepare(all.find((h) => h.submission.id === "ridgeway-foods")!, all);
  process.env.ANTHROPIC_API_KEY = "test-key";
  answers = [
    message("tool_use", [{ type: "tool_use", id: "toolu_1", name: "read_appetite_guide", input: { group: "claims" } }]),
    message("end_turn", [{ type: "text", text: JSON.stringify({ recommendation: "quote", summary: "Looks fine.", reasons: [], next: "Nothing." }) }]),
  ];
  self = { ...self, state: await agents.runStep("triage", self, all, defaults) };
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(seen.length, 2);
  assert.match(seen[0].beta, /server-side-fallback/);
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
  await actions.act(ws, all.find((h) => h.submission.id === id)!, all, who, action, (await store.getSettings(ws)).settings);
  return (await store.loadAll(ws)).find((h) => h.submission.id === id)!;
}
async function run(ws: string, id: string) {
  const all = await store.loadAll(ws);
  const self = await prepare(all.find((h) => h.submission.id === id)!, all);
  await store.saveState(ws, self.state);
  await actions.routeFlagged(ws, self, all, defaults);
}

test("a file above an underwriter's limit goes straight to the senior, and a quote needs a price and every building detail", async () => {
  const id = "delmar-print-works";
  await run("a", id);
  await assert.rejects(act("a", id, ruth, { type: "decide", decision: "decline", reason: "Not mine yet" }), /with the underwriting assistant now/);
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
  assert.deepEqual([where.ask, where.outside, where.pass, where.others, where.new.length], [["tolland-furniture"], ["copper-finch-distilling"], ["benning-hotels"], ["sparrowhawk-displays"], 7]);
  assert.deepEqual(waitingFor(await groups(owen)).map((r) => r.id), ["sparrowhawk-displays"]);
});

test("a referral goes to the next person whose authority covers it", () => {
  const copy = structuredClone(owen); // a screen gets a copy, not the same object
  assert.equal(nextUp(copy, 1_000_000, defaults)?.name, "Ruth Calder");
  assert.equal(nextUp(copy, 60_000_000, defaults)?.name, "Grant Ellery");
  assert.equal(nextUp(grant, 60_000_000, defaults), undefined);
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
  await assert.rejects(act("d", id, owen, { type: "dispute", text: "They stopped selling fireworks" }), /assistant adds/);
  self = await act("d", id, nora, { type: "dispute", text: "They stopped selling fireworks last year" });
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
  assert.equal((await look("copper-finch-distilling", { redFlags: ["distilling"] })).confidence!.level, "quick");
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
  assert.deepEqual(["Owen Marsh", "Ruth Calder", "Grant Ellery"].map((n) => secondLook(n, 1_000_000, defaults).name), ["Ruth Calder", "Grant Ellery", "Grant Ellery"]);
  assert.equal(secondLook("Owen Marsh", 60_000_000, defaults).name, "Grant Ellery");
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

test("the record: every change is in it, an edit or a removal shows, and workspaces stay apart", async () => {
  const sub = inbox().find((h) => h.submission.id === "delmar-print-works")!.submission;
  const events = await store.getEvents("a", sub);
  assert.deepEqual(events.map((e) => e.what), ["Sent the submission", "Passed to Ruth Calder", "Corrected year built for Akron", "Decided: quote"]);
  assert.equal(store.recordIntact(events), true);
  assert.equal(store.recordIntact(events.map((e, i) => (i === 2 ? { ...e, who: "Someone else" } : e))), false);
  assert.equal(store.recordIntact(events.filter((_, i) => i !== 2)), false);
  assert.equal((await store.getState("b", sub.id)).stage, "arrived");
  await store.resetWorkspace("a");
  assert.equal((await store.getState("a", sub.id)).stage, "arrived");
});
