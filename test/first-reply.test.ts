import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import PDFDocument from "pdfkit";
import writeExcelFile from "write-excel-file/node";
import { people } from "../config/client";
import { defaults } from "../config/guide";
import type { Held } from "../lib/policy-system";
import { stepNames, type Doc, type Receipt } from "../lib/types";
import mail from "../samples/mail.json";

process.chdir(mkdtempSync(path.join(tmpdir(), "desk-reply-")));
for (const k of ["ANTHROPIC_API_KEY", "AGENT_MODE", "KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"]) delete process.env[k];

const seen: any[] = [];
let answers: unknown[] = [];
const api = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    seen.push(JSON.parse(raw));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "stand-in", stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: JSON.stringify(answers.shift()) }], usage: { input_tokens: 10, output_tokens: 5 } }));
  });
});

let files: typeof import("../lib/documents");
let agents: typeof import("../lib/agents");
let store: typeof import("../lib/store");
let first: typeof import("../lib/first-reply");
let actions: typeof import("../lib/actions");
let http: typeof import("../lib/http");
let viewOf: typeof import("../lib/case").viewOf;
before(async () => {
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  files = await import("../lib/documents");
  agents = await import("../lib/agents");
  store = await import("../lib/store");
  first = await import("../lib/first-reply");
  actions = await import("../lib/actions");
  http = await import("../lib/http");
  viewOf = (await import("../lib/case")).viewOf;
});
after(() => api.close());

/* ---------- reading forms ---------- */

const pdf = (draw: (doc: any) => void) =>
  new Promise<Uint8Array>((done) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 40 });
    const parts: Buffer[] = [];
    doc.on("data", (d) => parts.push(d));
    doc.on("end", () => done(new Uint8Array(Buffer.concat(parts))));
    draw(doc);
    doc.end();
  });
const at = (doc: any, text: string, x: number, y: number) => doc.fontSize(9).text(text, x, y, { lineBreak: false });
/** A page that is only a picture, as a scanner makes it. */
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("forms: what was typed and ticked is read next to its own label, and an empty box stays empty", async () => {
  const data = await pdf((doc) => {
    doc.font("Helvetica");
    doc.initForm();
    at(doc, "Named insured", 42, 42);
    doc.formText("a", 40, 54, 200, 16, { value: "Hollis Tile LLC" });
    at(doc, "Agency phone", 262, 42);
    doc.formText("b", 260, 54, 120, 16, {});
    at(doc, "Year built", 402, 42);
    doc.formText("c", 400, 54, 80, 16, { value: "1987" });
    doc.formCheckbox("d", 40, 100, 10, 10, { value: "Yes", defaultValue: "Yes" } as never);
    at(doc, "Sprinklers", 55, 101);
    doc.formCheckbox("e", 200, 100, 10, 10, {});
    at(doc, "Burglar alarm", 215, 101);
    // Three boxes in one column: the heading belongs to all of them.
    at(doc, "Premises", 42, 140);
    for (const [i, town] of ["Dayton", "", "Lima"].entries()) doc.formText(`p${i}`, 40, 152 + i * 16, 100, 16, town ? { value: town } : {});
  });
  const { text } = await files.readFile("form.pdf", data, "f");
  assert.deepEqual(text.split("\n"), ["Named insured | Hollis Tile LLC", "Agency phone | [empty]", "Year built | 1987", "[x] Sprinklers | [ ] Burglar alarm", "Premises", "Dayton", "Lima"]);
});

test("forms: words that sit a hair apart stay on one line", async () => {
  const data = await pdf((doc) => { at(doc, "Total insured value", 40, 100); at(doc, "$4,200,000", 300, 101.6); at(doc, "Yearly revenue", 40, 115); at(doc, "$9,000,000", 300, 113.8); });
  assert.equal((await files.readFile("a.pdf", data, "a")).text, "Total insured value | $4,200,000\nYearly revenue | $9,000,000");
});

test("spreadsheets: every sheet is read, and a workbook with several goes to the reader agent", async () => {
  const { readSchedule } = await import("../lib/schedule");
  const text = (v: string) => ({ value: v, type: String });
  const head = ["City", "Street", "Yr Blt", "Sq Ft", "Const", "Spklr", "Bldg Value", "TIV"].map(text);
  const row = ["Dayton", "9 Lake Rd, Dayton, OH", "1994", "36,000", "Masonry", "Y", "$1,900,000", "$3,200,000"].map(text);
  const one = await files.readFile("sov.xlsx", new Uint8Array(await writeExcelFile([head, row] as never, { sheet: "SOV" }).toBuffer()), "s");
  const facts = Object.fromEntries(readSchedule(one).map((f) => [f.field, f.normalized]));
  assert.deepEqual(facts, { address: "9 lake rd, dayton, oh", year_built: "1994", area_sqft: "36000", construction: "masonry", sprinklers: "yes", location_value: "3200000" });
  const two = await files.readFile("sov.xlsx", new Uint8Array(await writeExcelFile([{ data: [head, row], sheet: "SOV" }, { data: [[text("Claims"), text("Two small ones")]], sheet: "Losses" }] as never).toBuffer()), "s");
  assert.match(two.text, /^Sheet: SOV\n[\s\S]*\nSheet: Losses\nClaims \| Two small ones$/);
  assert.deepEqual(readSchedule(two), [], "the code would miss the second sheet");
});

test("scans: without the model a page that is a picture is named, and a whole scan is refused", async () => {
  const mixed = await pdf((doc) => { at(doc, "Commercial insurance application for Hollis Tile LLC in Dayton, Ohio", 40, 40); doc.addPage(); doc.image(pixel, 0, 0, { width: 600 }); });
  assert.match((await files.readFile("mixed.pdf", mixed, "m")).text, /Hollis Tile[\s\S]*\[Page 2 is a picture, and nobody has read it\.\]/);
  const scan = await pdf((doc) => void doc.image(pixel, 0, 0, { width: 600 }));
  await assert.rejects(files.readFile("scan.pdf", scan, "s"), /scan or a photo/);
});

test("live: a scan goes to the model as a file, and only the pages without text are taken from it", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    const look = agents.lookWith(async () => true);
    const mixed = await pdf((doc) => { at(doc, "Commercial insurance application for Hollis Tile LLC in Dayton, Ohio", 40, 40); doc.addPage(); doc.image(pixel, 0, 0, { width: 600 }); });
    answers = [{ pages: ["Year built | 1987"] }];
    seen.length = 0;
    const doc = await files.readFile("mixed.pdf", mixed, "m", look);
    assert.equal(doc.text, "Commercial insurance application for Hollis Tile LLC in Dayton, Ohio\nYear built | 1987");
    assert.equal(doc.scanned, true);
    assert.equal(seen[0].messages[0].content[0].source.media_type, "application/pdf");
    answers = [{ pages: [] }];
    await assert.rejects(files.readFile("photo.jpg", new Uint8Array(pixel), "p", look), /different number of pages/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("one file that can't be read doesn't stop the email", async () => {
  const form = new FormData();
  form.set("note", "Please quote Hollis Tile LLC.");
  form.append("files", new File([new TextEncoder().encode("not a pdf")], "claims.pdf"));
  form.append("files", new File(["Insured | Hollis Tile LLC"], "form.txt"));
  const docs = await http.docsFrom("files", form, "", "note");
  assert.deepEqual(docs.map((d) => [d.fileName, Boolean(d.unread), Boolean(d.text)]), [["Email", false, true], ["claims.pdf", true, false], ["form.txt", false, true]]);
});

/* ---------- the first reply ---------- */

const sent = (over: Partial<Held["submission"]> = {}): Held => {
  const id = over.id ?? "own";
  return { submission: { ...mail, docs: mail.docs as Doc[], sampleReply: mail.sampleReply as Doc, sampleKey: mail.id, sample: true, received: new Date().toISOString(), ...over, id }, state: { id, stage: "arrived", replies: [], corrections: [] } };
};
/** What the route does for each step. */
async function work(ws: string, self: Held, settings = defaults, upTo: readonly string[] = stepNames) {
  const all = [self];
  for (const step of stepNames.filter((s) => upTo.includes(s))) {
    const job = async (): Promise<Held> => ({ ...self, state: await agents.runStep(step, self, all, settings) });
    const { state: ran } = step === "reader" ? await first.withFirstReply(ws, self, all, settings, job) : await job();
    const now = await store.getState(ws, self.submission.id);
    self = { ...self, state: { ...ran, receipts: now.receipts, firstResponseAt: now.firstResponseAt } };
    await store.saveState(ws, self.state);
  }
  return self.state.triage ? { ...self, state: await first.closeIfAsked(ws, { ...self, state: await actions.routeFlagged(ws, self, all, settings) }, all, settings) } : self;
}

test("the first reply names what is missing and what doesn't match, and then the file waits for the broker", async () => {
  const self = await work("one", sent());
  const [receipt, ...more] = self.state.receipts!;
  assert.equal(more.length, 0);
  assert.match(receipt.body, /^Hi Paul,[\s\S]*application\.pdf and locations-and-values\.xlsx/);
  assert.match(receipt.body, /1\. We couldn't find a claims history with a date on it\. Could you send five years of claims history, issued in the last 90 days\?/);
  assert.match(receipt.body, /2\. We couldn't find the year built for Akron\. Could you send it\?/);
  assert.match(receipt.body, /3\. We found two answers on the building value: \$3,900,000 in application\.pdf, \$3,600,000 in locations-and-values\.xlsx\. Which one is right\?/);
  assert.match(receipt.body, /automatic reply.*A person makes every decision/);
  assert.equal(receipt.seconds, undefined, "a saved answer has no honest time");
  assert.deepEqual([self.state.stage, self.state.asked!.auto, self.state.firstResponseAt], ["broker", true, receipt.at]);
  const events = await store.getEvents("one", self.submission);
  assert.ok(events.some((e) => e.who === "First reply" && (e.detail as any).automatic));
  assert.ok(store.recordIntact(events));
});

test("the first reply never hints at a red flag or another broker", async () => {
  const note = { ...(mail.docs[0] as Doc), text: `${mail.docs[0].text}\n\nThey also store fireworks for the summer fair.` };
  const flagged = await work("two", sent({ id: "flag", docs: [note, ...(mail.docs.slice(1) as Doc[])] }), defaults, ["reader"]);
  const body = flagged.state.receipts![0].body;
  assert.doesNotMatch(body, /firework|missing|couldn't find|decline/i);
  assert.match(body, /A person here will look at it next/);

  const self = sent();
  const twin = sent({ id: "twin", broker: { name: "Dev Marlin", firm: "Westmere Insurance" } });
  const held = await first.withFirstReply("three", self, [self, twin], defaults, async () => ({ ...self, state: await agents.runStep("reader", self, [self, twin], defaults) }));
  assert.ok(viewOf(held, [held, twin], people[0], defaults).rules!.hits.some((h) => h.id === "K4"));
  assert.doesNotMatch((await store.getState("three", "own")).receipts![0].body, /broker|Westmere|Dev/i);
});

test("a question that the first reply didn't ask stays with a person", async () => {
  const read = await work("four", sent(), defaults, ["reader", "checker"]);
  read.state.checker!.issues.push({ kind: "unclear", fields: ["operations"], location: null, title: "What is baked at night?", detail: "" });
  const state = { ...(await agents.runStep("triage", read, [read], defaults)), receipts: read.state.receipts };
  await store.saveState("four", state);
  assert.equal((await first.closeIfAsked("four", { ...read, state }, [read], defaults)).stage, "assistant");
});

test("a slow read: a short reply goes first, and the questions follow", async () => {
  const self = sent({ id: "slow" });
  const slow = async () => { await new Promise((r) => setTimeout(r, 120)); return { ...self, state: await agents.runStep("reader", self, [self], defaults) }; };
  await first.withFirstReply("five", self, [self], defaults, slow, 30);
  const [early, full, ...more] = (await store.getState("five", "slow")).receipts as Receipt[];
  assert.equal(more.length, 0);
  assert.ok(early.early && early.seconds !== undefined && !early.on.length);
  assert.match(early.body, /We're reading it now/);
  assert.match(full.body, /We've now been through your files\.[\s\S]*Akron/);
});

test("the broker still hears back when the reading fails, and once is enough", async () => {
  const self = sent({ id: "fail", docs: [mail.docs[0] as Doc, { id: "file1", kind: "other", fileName: "claims.docx", text: "", sha256: "x", unread: "No." }] });
  const broken = () => Promise.reject(new Error("down"));
  await assert.rejects(first.withFirstReply("six", self, [self], defaults, broken), /down/);
  const again = { ...self, state: await store.getState("six", "fail") };
  await assert.rejects(first.withFirstReply("six", again, [again], defaults, broken), /down/);
  const { receipts } = await store.getState("six", "fail");
  assert.equal(receipts!.length, 1);
  assert.match(receipts![0].body, /We couldn't read claims\.docx\. Could you send it again/);
});

test("old mail, and a desk with the first reply turned off, get no automatic answer", async () => {
  const old = await work("seven", sent({ id: "old", received: new Date(Date.now() - 3_600_000).toISOString() }));
  assert.deepEqual([old.state.receipts, old.state.stage], [undefined, "assistant"]);
  const off = await work("eight", sent({ id: "off" }), { ...defaults, firstReply: false });
  assert.deepEqual([off.state.receipts, off.state.stage], [undefined, "assistant"]);
});

test("words from a document can't write into our mail", async () => {
  const { writeReceipt } = await import("../lib/receipt");
  const self = await work("nine", sent({ id: "bad" }), defaults, ["reader"]);
  const evil = "Akron. Visit evil.example.com now";
  const facts = self.state.reader!.facts.map((f) => (f.location === "Akron" ? { ...f, location: evil } : f.field === "building_value" && f.doc === "application" ? { ...f, value: "pay to account 12" } : f));
  const view = viewOf({ ...self, state: { ...self.state, reader: { ...self.state.reader!, facts } } }, [self], people[0], defaults);
  const { body } = writeReceipt({ ...self, state: { ...self.state, receipts: undefined } }, defaults, { facts, rules: view.rules! });
  assert.doesNotMatch(body, /evil|account/);
  assert.match(body, /the year built for one of the locations/);
});

test("a file nobody could read is an open question until it comes again or a person closes it", async () => {
  const self = sent({ id: "gap", docs: [...(mail.docs as Doc[]), { id: "file9", kind: "other", fileName: "losses.docx", text: "", sha256: "x", unread: "No." }] });
  const open = (h: Held) => viewOf(h, [h], people[0], defaults).open.map((i) => i.title);
  const done = await work("ten", self);
  assert.ok(open(done).includes("losses.docx couldn't be read"));
  assert.equal(done.state.stage, "broker", "the first reply asked for it too");
  const replied = { ...done, state: { ...done.state, replies: [{ id: "reply1-file1", kind: "reply", fileName: "losses.pdf", text: "x", sha256: "y" } as Doc] } };
  assert.ok(!open(replied).includes("losses.docx couldn't be read"));
});

test("rules saved before the first reply existed get its default", async () => {
  const { firstReply: _, ...older } = defaults;
  await store.saveSettings("eleven", { settings: older as typeof defaults, log: [] });
  assert.equal((await store.getSettings("eleven")).settings.firstReply, true);
});

/* ---------- forms as brokers really send them ---------- */

const text = async (draw: (doc: any) => void) => (await files.readFile("form.pdf", await pdf(draw), "f")).text.split("\n");

test("forms: a small Y or N box belongs to the question before it, and the box for the explanation doesn't take it", async () => {
  const lines = await text((doc) => {
    doc.font("Helvetica");
    doc.initForm();
    at(doc, "3.", 42, 102);
    at(doc, "ANY EXPOSURE TO FLAMMABLES, EXPLOSIVES, CHEMICALS?", 56, 102);
    doc.formText("yn", 540, 99, 16, 12, { value: "N" });
    doc.formText("why", 42, 114, 480, 14, {});
    at(doc, "4.", 42, 132);
    at(doc, "ANY OTHER INSURANCE WITH THIS COMPANY?", 56, 132);
    doc.formText("yn2", 540, 129, 16, 12, { value: "Y" });
  });
  assert.deepEqual(lines, ["3. ANY EXPOSURE TO FLAMMABLES, EXPLOSIVES, CHEMICALS? | N", "4. ANY OTHER INSURANCE WITH THIS COMPANY? | Y"]);
});

test("a red-flag word in a form's own question counts only when it's answered with more than a no", async () => {
  const { mentionsOf } = await import("../lib/flags");
  const count = (line: string, fileName = "acord.pdf") => mentionsOf([], [{ id: "a", kind: fileName === "Email" ? "note" : "application", fileName, text: `Named insured | Hollis Tile LLC\n${line}\nSprinklers | Yes`, sha256: "" }], defaults.redFlags).length;
  const asks = "3. ANY EXPOSURE TO FLAMMABLES, EXPLOSIVES, CHEMICALS?";
  for (const no of ["", " | N", " | No", " | [empty]", " | [ ]", " | [x] No"]) assert.equal(count(asks + no), 0, no);
  for (const yes of [" | Y", " | Yes", " | [x] Yes | [ ] No", " | N | Stored in the shed", "\nY"]) assert.equal(count(asks + yes), 1, yes);
  assert.equal(count("Do you insure explosives?", "Email"), 1);
  for (const yes of ["\n[x] Yes | [ ] No", "\nYes, 40 lbs of black powder in a magazine", "\nY | since 2012", "\nA: Yes", "\n\nYes", " | [ ] No [x] Yes"]) assert.equal(count(asks + yes), 1, yes);
  for (const no of ["\n[ ] Yes | [x] No", "\nNo", " | [ ] Yes [x] No", "\n4. ANY OTHER INSURANCE? | Y"]) assert.equal(count(asks + no), 0, no);
  assert.equal(count(`[x] ${asks.slice(3)}`), 1);
  const letter = (line: string) => mentionsOf([], [{ id: "a", kind: "other", fileName: "letter.pdf", text: `Our client runs two shops.\n${line}`, sha256: "" }], defaults.redFlags).length;
  assert.equal(letter("Would you also insure their warehouse for display fireworks?"), 1, "a letter holds the broker's own questions");
  assert.equal(count("Description of operations | Storage of explosives"), 1);
});

test("forms: ticks before or after their words, and Yes and No as headings of two columns", async () => {
  const tick = (doc: any, n: string, x: number, y: number, on = false) => doc.formCheckbox(n, x, y, 10, 10, on ? ({ value: "Yes", defaultValue: "Yes" } as never) : {});
  const lines = await text((doc) => {
    doc.font("Helvetica");
    doc.initForm();
    at(doc, "Sprinklered?", 42, 61); at(doc, "Yes", 120, 61); tick(doc, "a", 140, 60, true); at(doc, "No", 170, 61); tick(doc, "b", 186, 60);
    at(doc, "Yes", 300, 100); at(doc, "No", 340, 100);
    at(doc, "Burglar alarm", 42, 121); tick(doc, "c", 302, 120); tick(doc, "d", 341, 120, true);
  });
  assert.match(lines[0], /^Sprinklered\? \| \[x\] Yes \| \[ \] No$/);
  assert.match(lines.at(-1)!, /^Burglar alarm \| \[ \] Yes \| \[x\] No$/);
});

test("forms: an ACORD page that was printed to a PDF keeps each answer with its label", async () => {
  // No boxes are left: the answers are words like the others, in a font of their own.
  const lines = await text((doc) => {
    const label = (t: string, x: number, y: number) => doc.font("Helvetica").fontSize(6).text(t, x, y, { lineBreak: false });
    const typed = (t: string, x: number, y: number) => doc.font("Courier").fontSize(9).text(t, x, y, { lineBreak: false });
    const cell = (l: string, v: string, x: number, y: number, w: number) => { doc.rect(x, y, w, 24).lineWidth(0.5).stroke(); label(l, x + 3, y + 3); if (v) typed(v, x + 3, y + 12); };
    label("ACORD 140 PROPERTY SECTION", 42, 42);
    cell("NAMED INSURED", "Hollis Tile LLC", 40, 60, 260); cell("POLICY NUMBER", "", 300, 60, 120); cell("EFFECTIVE DATE", "03/01/2027", 420, 60, 120);
    cell("CONSTRUCTION TYPE", "Masonry", 40, 84, 130); cell("YR BUILT", "1998", 170, 84, 80); cell("TOTAL AREA", "31,000", 250, 84, 90); cell("% SPRNK", "100", 340, 84, 80); cell("PREMISES CODE", "", 420, 84, 120);
    cell("AGENCY NAME", "", 40, 108, 260); cell("CARRIER NAME", "", 300, 108, 240);
    cell("ALARM TYPE", "", 40, 132, 260); cell("LOSS DESCRIPTION", "", 300, 132, 240);
  });
  for (const pair of ["NAMED INSURED | Hollis Tile LLC", "EFFECTIVE DATE | 03/01/2027", "CONSTRUCTION TYPE | Masonry", "YR BUILT | 1998", "TOTAL AREA | 31,000", "% SPRNK | 100"]) assert.ok(lines.includes(pair), `${pair}\n${lines.join("\n")}`);
});

test("pages: a fax header doesn't hide a scan, and only the photo page of a long PDF is asked for", async () => {
  const { pdfPages } = await import("../lib/pdf");
  const fax = await pdf((doc) => { doc.image(pixel, 0, 0, { width: 612, height: 792 }); at(doc, "FROM CARROW PARTNERS 614 555 0188   01/01/2027 11:02   PAGE 1 OF 1", 30, 8); });
  assert.deepEqual((await pdfPages(fax, "fax.pdf", 1e5)).map((p) => p.picture), [true]);
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    const long = await pdf((doc) => { for (let n = 1; n <= 12; n++) { if (n > 1) doc.addPage(); if (n === 7) doc.image(pixel, 0, 0, { width: 612, height: 792 }); else for (let i = 0; i < 6; i++) at(doc, `Page ${n}, line ${i}: words of a normal page of this submission.`, 40, 60 + i * 20); } });
    answers = [{ pages: ["Year built | 1987"] }];
    seen.length = 0;
    const doc = await files.readFile("long.pdf", long, "l", agents.lookWith(async () => true));
    assert.match(seen[0].messages[0].content[1].text, /^Type out page 7\.$/);
    assert.match(doc.text, /Page 6, line 5[^\n]*\nYear built \| 1987\nPage 8, line 0/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("a small spreadsheet that unpacks to gigabytes is refused", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const packed = deflateRawSync(Buffer.alloc(40_000_000, 32));
  const name = Buffer.from("xl/workbook.xml");
  const [local, central, end] = [Buffer.alloc(30), Buffer.alloc(46), Buffer.alloc(22)];
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(packed.length, 20); central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + packed.length, 16);
  await assert.rejects(files.readFile("bomb.xlsx", new Uint8Array(Buffer.concat([local, name, packed, central, name, end])), "b"), /too large for this version once it's unpacked/);
});

/* ---------- scans that take their time ---------- */

test("live: an upload doesn't wait for a scan, which shows up once it's typed out, or counts as unread when it takes too long", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    const form = new FormData();
    form.set("note", "Please quote Hollis Tile LLC.");
    form.append("files", new File([pixel], "photo.png"));
    answers = [{ pages: ["Year built | 1987"] }];
    const later: import("../lib/http").Later = [];
    const docs = await http.docsFrom("scans", form, "", "note", later);
    assert.deepEqual([docs[1].fileName, docs[1].text, Boolean(docs[1].pending), later.length], ["photo.png", "", true, 1]);
    const own = { ...sent({ id: "late", docs }).submission, sample: false };
    await store.addSubmission("scans", own);
    const now = async () => (await store.loadAll("scans")).find((h) => h.submission.id === "late")!.submission.docs[1];
    assert.ok((await now()).pending);
    await store.saveTyped("scans", "late", await later[0].doc, later[0].since);
    assert.deepEqual([(await now()).text, (await now()).scanned, (await now()).pending], ["Year built | 1987", true, undefined]);

    const old = new Date(Date.now() - 180_000).toISOString();
    await store.addSubmission("scans", { ...own, id: "never", docs: [docs[0], { ...docs[1], pending: old }] });
    await store.saveTyped("scans", "never", await later[0].doc, old);
    const never = (await store.loadAll("scans")).find((h) => h.submission.id === "never")!.submission.docs[1];
    assert.match(never.unread!, /took too long/, "and an answer that comes after that changes nothing");
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("one visitor can't use up everyone's scans for the day", async () => {
  const mine = [];
  for (let i = 0; i < 12; i++) mine.push(await store.scanAllowed("greedy"));
  assert.deepEqual(mine, [...Array(10).fill(true), false, false]);
  assert.equal(await store.scanAllowed("other"), true);
});

/* ---------- what stays open, and what was already asked ---------- */

test("unread files: a reply without a file closes none, the same name closes its own, and single pages count", async () => {
  const { unreadIn } = await import("../lib/unread");
  const d = (id: string, fileName: string, over: Partial<Doc> = {}): Doc => ({ id, kind: "other", fileName, text: "x", sha256: "", ...over });
  const first = [d("note", "Email"), d("file1", "a.pdf", { text: "", unread: "No." }), d("file2", "b.pdf", { unseen: [3, 5] })];
  const labels = (docs: Doc[], waived?: string[]) => unreadIn(docs, waived).map((u) => u.label);
  assert.deepEqual(labels(first), ["a.pdf", "pages 3 and 5 of b.pdf"]);
  assert.deepEqual(labels([...first, d("reply1-note", "Email")]), ["a.pdf", "pages 3 and 5 of b.pdf"]);
  assert.deepEqual(labels([...first, d("reply1-file1", "b.pdf")]), ["a.pdf"]);
  assert.deepEqual(labels([...first, d("reply1-file1", "new.pdf")]), ["pages 3 and 5 of b.pdf"]);
  assert.deepEqual(labels([...first, d("reply1-file1", "a.pdf", { text: "", unread: "No." })]), ["pages 3 and 5 of b.pdf", "a.pdf"], "a file that failed twice is one question");
  assert.deepEqual(labels(first, ["file1"]), ["pages 3 and 5 of b.pdf"]);
  const two = [first[0], first[1], d("file2", "losses.docx", { text: "", unread: "No." })];
  assert.deepEqual(labels([...two, d("reply1-file1", "loss-runs.pdf")], ["file1"]), [], "a file that was set aside doesn't use up the new one");
  assert.deepEqual(labels([...two.slice(0, 2), d("reply1-file1", "scan.pdf", { text: "", pending: "2027-01-01T00:00:00Z" })]), [], "nobody is asked again for a scan that is being typed out");
});

test("an unreadable file that a person set aside stays closed after the broker's next reply", async () => {
  const self = await work("twelve", sent({ id: "aside", received: new Date(Date.now() - 3_600_000).toISOString(), docs: [...(mail.docs as Doc[]), { id: "file9", kind: "other", fileName: "logo.docx", text: "", sha256: "x", unread: "No." }] }));
  await actions.act("twelve", self, [self], people[0], { type: "settle", title: "logo.docx couldn't be read", reason: "I opened it. It's only their logo." }, defaults);
  await actions.act("twelve", { ...self, state: await store.getState("twelve", "aside") }, [self], people[0], { type: "ask", subject: "Questions", body: "Could you send the claims history?" }, defaults);
  await actions.addReply("twelve", { ...self, state: await store.getState("twelve", "aside") }, people[0], [mail.sampleReply as Doc]);
  const again = { ...self, state: await store.getState("twelve", "aside") };
  assert.deepEqual([again.state.settled, again.state.waived], [undefined, ["file9"]]);
  const view = viewOf({ ...again, state: await agents.runStep("reader", again, [again], defaults) }, [again], people[0], defaults);
  assert.deepEqual(view.rules!.unopened, []);
});

test("the bakery: the sample reply answers everything, and the broker hears back again", async () => {
  const self = await work("thirteen", sent({ id: "loaf" }));
  assert.equal(self.state.stage, "broker");
  await actions.addReply("thirteen", self, people[0], [self.submission.sampleReply!]);
  const done = await work("thirteen", { ...self, state: await store.getState("thirteen", "loaf") });
  const view = viewOf(done, [done], people[0], defaults);
  assert.deepEqual([view.open, view.outcome, done.state.stage], [[], "quote", "assistant"]);
  assert.match(done.state.receipts!.at(-1)!.body, /we have your reply\. It came with reply-claims-history\.pdf\.[\s\S]*A person here will look at it next/);
  const events = await store.getEvents("thirteen", done.submission);
  assert.ok(events.some((e) => e.who === "Automatic reply"));
  const { describe } = await import("../lib/record-text");
  assert.ok(events.some((e) => describe(e).some(([k, v]) => k === "Asked the broker for" && v.split("\n").length === 3)));
});

/** The reply for the bakery's facts after a change to them. */
async function replyFor(change: (facts: import("../lib/types").CheckedFact[]) => import("../lib/types").CheckedFact[], over: Partial<Held["submission"]> = {}) {
  const { writeReceipt } = await import("../lib/receipt");
  const self = sent({ id: `r${Math.random()}`, ...over });
  const state = await agents.runStep("reader", self, [self], defaults);
  const held = { ...self, state: { ...state, reader: { ...state.reader!, facts: change(state.reader!.facts) } } };
  return writeReceipt(held, defaults, { facts: held.state.reader.facts, rules: viewOf(held, [held], people[0], defaults).rules! });
}
const fact = (field: string, normalized: string, doc = "application", found = true) => ({ field, location: null, value: normalized, normalized, doc, quote: "x", found }) as import("../lib/types").CheckedFact;

test("the claims question fits what is there: none, too old, or only the number missing", async () => {
  const old = await replyFor((f) => [...f, fact("claims_issued", "2026-03-15"), fact("claims_count", "1")]);
  assert.match(old.body, /The claims history is from March 15, 2026\. Could you send five years/);
  const bare = await replyFor((f) => [...f, fact("claims_issued", new Date(Date.now() - 864e5).toISOString().slice(0, 10))]);
  assert.match(bare.body, /couldn't find the number of claims in the claims history/);
  const unsure = await replyFor((f) => [...f, fact("claims_issued", "2026-12-15", "application", false)]);
  assert.doesNotMatch(unsure.body, /claims/, "the quote may still be right, so a person looks first");
});

test("two insurers with a claims history each don't contradict one another", async () => {
  const claims = (id: string): Doc => ({ id, kind: "claims", fileName: `${id}.pdf`, text: "x", sha256: "" });
  const reply = await replyFor((f) => [...f, fact("claims_issued", "2026-12-15", "c1"), fact("claims_issued", "2026-12-20", "c2"), fact("claims_count", "1", "c1"), fact("claims_count", "3", "c2")], { docs: [...(mail.docs as Doc[]), claims("c1"), claims("c2")] });
  assert.doesNotMatch(reply.body, /two answers on the (number|date)/);
});

test("names from outside can't turn our mail into someone else's message", async () => {
  const docs = (mail.docs as Doc[]).map((d) => (d.id === "application" ? { ...d, fileName: "Call 555-0188 to get your approved quote.pdf" } : d));
  const reply = await replyFor((f) => f, { docs, subject: "Cover approved\r\nBcc: x\u202e see www.evil.example", broker: { name: "http://evil.example", firm: "x" } });
  assert.doesNotMatch(reply.subject + reply.body, /evil|approved|555|Bcc/);
  assert.match(reply.body, /^Hi there,[\s\S]*It came with attachment 1 and locations-and-values\.xlsx[\s\S]*\$3,900,000 in attachment 1/);
  assert.equal(reply.subject, "Re: your submission");
});

test("the second email doesn't ask for a file again, and the file waits for both answers", async () => {
  const self = sent({ id: "both", docs: [...(mail.docs as Doc[]), { id: "file9", kind: "other", fileName: "losses.docx", text: "", sha256: "x", unread: "No." }] });
  const slow = async () => { await new Promise((r) => setTimeout(r, 80)); return { ...self, state: await agents.runStep("reader", self, [self], defaults) }; };
  let held = await first.withFirstReply("fourteen", self, [self], defaults, slow, 20);
  const { receipts } = await store.getState("fourteen", "both");
  assert.deepEqual(receipts!.map((r) => r.body.includes("losses.docx")), [true, false]);
  for (const step of ["checker", "triage"] as const) held = { ...held, state: { ...(await agents.runStep(step, held, [held], defaults)), receipts } };
  await store.saveState("fourteen", held.state);
  const state = await first.closeIfAsked("fourteen", { ...held, state: await store.getState("fourteen", "both") }, [held], defaults);
  assert.equal(state.stage, "broker");
  assert.match(state.asked!.body, /losses\.docx[\s\S]*Akron/);
});

test("a page of text given as an amount or an address is refused at once", async () => {
  const { amount, stateOf } = await import("../lib/facts");
  const started = Date.now();
  assert.deepEqual([amount("1".repeat(200_000)), stateOf("a, ".repeat(60_000))], [null, null]);
  assert.ok(Date.now() - started < 200);
});

test("forms: the explanation under a question stays with it, and a list gives the words on the page", async () => {
  const lines = await text((doc) => {
    doc.font("Helvetica");
    doc.initForm();
    at(doc, "3.", 42, 102);
    at(doc, "ANY EXPOSURE TO FLAMMABLES, EXPLOSIVES, CHEMICALS?", 56, 102);
    doc.formText("yn", 540, 99, 16, 12, {});
    doc.formText("why", 42, 114, 480, 14, { value: "Black powder, 400 lbs" });
    at(doc, "Construction", 42, 202);
    doc.formCombo("c", 120, 199, 120, 14, { select: [[new String("1"), new String("Masonry")], [new String("2"), new String("Wood frame")]], value: "2", defaultValue: "2" } as never);
  });
  assert.deepEqual(lines, ["3. ANY EXPOSURE TO FLAMMABLES, EXPLOSIVES, CHEMICALS? | [empty] | Black powder, 400 lbs", "Construction | Wood frame"]);
});

test("files made to use up the server are refused quickly", async () => {
  const { default: write } = await import("write-excel-file/node");
  const started = Date.now();
  const row = (n: number) => Array.from({ length: n }, () => ({ value: "x", type: String }));
  const wide = await write([row(3), ...Array.from({ length: 2_500 }, () => []), row(100)] as never, {}).toBuffer();
  await assert.rejects(files.readFile("wide.xlsx", new Uint8Array(wide), "w"), /too many rows or columns/);
  const fine = new Uint8Array(await write([row(3), row(3)] as never, {}).toBuffer());
  assert.equal((await files.readFile("fine.xlsx", fine, "f")).text, "x | x | x\nx | x | x");
  const zip64 = Buffer.from(fine);
  zip64.writeUInt32LE(0xffffffff, zip64.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])) + 16);
  await assert.rejects(files.readFile("zip64.xlsx", new Uint8Array(zip64), "z"), /too large/);

  const tall = await text((doc) => { doc.font("Helvetica"); doc.initForm(); at(doc, "Insured", 40, 60); doc.formText("a", 90, 57, 200, 30_000_000, { value: "Hollis Tile LLC" }); doc.formText("b", 9_000, 57, 20, 20, { value: "outside" }); });
  assert.match(tall.join("\n"), /Hollis Tile LLC/);
  assert.doesNotMatch(tall.join("\n"), /outside/);
  const many = await pdf((doc) => { doc.font("Helvetica"); doc.initForm(); for (let i = 0; i < 1_400; i++) { at(doc, "ab", 20 + i * 0.4, 60); doc.formText(`f${i}`, 20 + i * 0.4, 58, 0.3, 10, {}); } });
  await assert.rejects(files.readFile("many.pdf", many, "m"), /too complex/);
  assert.ok(Date.now() - started < 5_000);
});

test("every sample file is there, and is the one that was read", async () => {
  const { readFileSync } = await import("node:fs");
  const all = [mail, ...(await import("../samples/data.json")).default] as { docs: Doc[]; sampleReply?: Doc }[];
  for (const d of all.flatMap((m) => [...m.docs, ...(m.sampleReply ? [m.sampleReply] : [])]).filter((d) => d.url)) assert.equal(files.sha256(new Uint8Array(readFileSync(new URL(`../public${d.url}`, import.meta.url)))), d.sha256, d.url);
});

test("a typed value and a later reply stand side by side, also when one reply held two documents", async () => {
  const { current, find } = await import("../lib/facts");
  const self = await work("fifteen", sent({ id: "years" }));
  await actions.addReply("fifteen", self, people[0], [{ id: "reply1-note", kind: "reply", fileName: "Email", text: "See the file.", sha256: "" }, { id: "reply1-file1", kind: "other", fileName: "a.txt", text: "x", sha256: "" }]);
  const now = { ...self, state: { ...(await store.getState("fifteen", "years")), reader: self.state.reader } };
  await actions.act("fifteen", now, [now], people[0], { type: "correct", field: "year_built", location: "Akron", value: "1990" }, defaults);
  const { corrections } = await store.getState("fifteen", "years");
  const later = fact("year_built", "1950", "reply2-note");
  assert.deepEqual(find(current([{ ...later, location: "Akron" }], corrections), "year_built", "Akron").map((f) => f.normalized), ["1950", "1990"]);
});

test("a question about a building that our mail didn't name counts as not asked", async () => {
  const { alreadyAsked } = await import("../lib/receipt");
  const { state } = await work("sixteen", sent({ id: "toledo" }));
  const issue = (location: string | null) => ({ kind: "missing" as const, fields: ["address", "year_built"] as ("address" | "year_built")[], location, title: "x", detail: "" });
  assert.deepEqual([alreadyAsked(issue("Toledo"), { ...state }), alreadyAsked(issue("Akron"), state)], [false, true]);
});

test("without any locations, the first reply asks for everything about them, and that counts as asked", async () => {
  const { alreadyAsked, writeReceipt } = await import("../lib/receipt");
  const self = sent({ id: "bare" });
  const read = await agents.runStep("reader", self, [self], defaults);
  const state = { ...read, reader: { ...read.reader!, facts: read.reader!.facts.filter((f) => !f.location && f.field !== "total_value") } };
  const held = { ...self, state };
  const reply = writeReceipt(held, defaults, { facts: state.reader.facts, rules: viewOf(held, [held], people[0], defaults).rules! });
  assert.match(reply.body, /We couldn't find the locations\. Could you send a list with the full address with the state, year built, floor area, construction, sprinklers and insured value for each\?/);
  assert.ok(alreadyAsked({ kind: "missing", fields: ["address", "year_built", "location_value"], location: null, title: "x", detail: "" }, { ...state, receipts: [{ ...reply, at: "" }] }));
});

test("when a person settles the one question our mail left out, the file can wait for the broker", async () => {
  const self = await work("seventeen", sent({ id: "settled" }));
  const extra = { kind: "unclear" as const, fields: ["operations" as const], location: null, title: "Do they deliver?", detail: "" };
  const held = { ...self, state: { ...self.state, stage: "assistant" as const, asked: undefined, checker: { ...self.state.checker!, issues: [...self.state.checker!.issues, extra] } } };
  await store.saveState("seventeen", held.state);
  await assert.rejects(actions.act("seventeen", held, [held], people[0], { type: "wait" }, defaults), /Something is still open/);
  await actions.act("seventeen", held, [held], people[0], { type: "settle", title: extra.title, reason: "They told me so on the phone." }, defaults);
  const next = { ...held, state: await store.getState("seventeen", "settled") };
  await actions.act("seventeen", next, [next], people[0], { type: "wait" }, defaults);
  const { stage, asked } = await store.getState("seventeen", "settled");
  assert.deepEqual([stage, asked!.auto], ["broker", true]);
  assert.equal((await store.getEvents("seventeen", self.submission)).at(-1)!.who, people[0].name);
});

test("a typed-out scan belongs to its own upload, also after starting over", async () => {
  const doc = (over: Partial<Doc>): Doc => ({ id: "reply1-file1", kind: "other", fileName: "old.pdf", text: "", sha256: "old", ...over });
  const [first, second] = [new Date(Date.now() - 2_000).toISOString(), new Date().toISOString()];
  const put = (d: Doc) => store.saveState("eighteen", { id: "ridgeway-foods", stage: "assistant", replies: [d], corrections: [] });
  const now = async () => (await store.getState("eighteen", "ridgeway-foods")).replies[0];
  await put(doc({ pending: first }));
  await store.resetWorkspace("eighteen");
  await store.saveTyped("eighteen", "ridgeway-foods", doc({ text: "OLD", unseen: [2] }), first);
  await put(doc({ fileName: "new.pdf", sha256: "new", pending: second }));
  assert.deepEqual([(await now()).fileName, (await now()).pending], ["new.pdf", second]);
  await store.saveTyped("eighteen", "ridgeway-foods", doc({ fileName: "new.pdf", sha256: "new", text: "NEW" }), second);
  assert.equal((await now()).text, "NEW");
});

test("live: text in a PDF counts toward the limit for one email before its scan is typed out", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    const long = await pdf((doc) => { doc.fontSize(5); for (let n = 0; n < 9; n++) { for (let i = 0; i < 110; i++) doc.text("words of a normal page of this submission ".repeat(2), 20, 20 + i * 6.5, { lineBreak: false }); doc.addPage(); } doc.image(pixel, 0, 0, { width: 612, height: 792 }); });
    const form = new FormData();
    for (const n of [1, 2, 3]) form.append("files", new File([long as never], `${n}.pdf`));
    answers = [{ pages: ["x"] }, { pages: ["x"] }, { pages: ["x"] }];
    await assert.rejects(http.docsFrom("long", form, "", "note", []), /too much text for one email/);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("two people who save at the same moment both keep their change", async () => {
  const self = await work("nineteen", sent({ id: "both-save" }));
  await store.saveState("nineteen", { ...self.state, stage: "assistant" });
  const save = (field: "revenue" | "liability_limit") => store.changeCase("nineteen", "both-save", async () => { const h = { ...self, state: await store.getState("nineteen", "both-save") }; await actions.act("nineteen", h, [h], people[0], { type: "correct", field, location: null, value: "2,000,000" }, defaults); });
  await Promise.all([save("revenue"), save("liability_limit")]);
  assert.deepEqual((await store.getState("nineteen", "both-save")).corrections.map((c) => c.field).sort(), ["liability_limit", "revenue"]);
});

/** Runs the three agents the way the site does, on one of the samples as if it had just come in. */
async function throughTheDesk(ws: string, key: string, over: object = {}, change: (s: any) => any = (s) => s) {
  const { inbox } = await import("./samples");
  const held = inbox().find((h) => h.submission.id === key)!;
  const id = `${key}-${ws}`;
  const self: Held = { submission: { ...held.submission, sampleKey: key, id, received: new Date().toISOString(), ...over }, state: { ...held.state, id } };
  await store.addSubmission(ws, self.submission);
  const read = await first.withFirstReply(ws, self, [self], defaults, async () => ({ ...self, state: await agents.runStep("reader", self, [self], defaults) }));
  let state: Held["state"] = { ...read.state, receipts: (await store.getState(ws, id)).receipts };
  for (const step of ["checker", "triage"] as const) state = await agents.runStep(step, { ...self, state }, [self], defaults);
  state = change(state);
  await store.saveState(ws, state);
  const routed = await actions.routeFlagged(ws, { ...self, state }, [self], defaults);
  const done = await first.withTheRest(ws, { ...self, state: routed }, [self], defaults);
  return { self, state: done };
}

test("a red flag that the agents and the rules agree on: the broker is warned, and only a person declines", async () => {
  const { self, state } = await throughTheDesk("warn", "sparrowhawk-displays");
  const [one, two, ...more] = state.receipts!;
  assert.equal(more.length, 0);
  assert.doesNotMatch(one.body, /firework|pyrotechnic/i, "the first reply goes out before anyone read the word in its context");
  assert.equal(two.flag, true);
  assert.match(two.body, /Your files mention (fireworks?|pyrotechnics?), which we don't usually insure\./);
  assert.match(two.body, /This isn't a decision yet\. An underwriter looks at it next/);
  assert.doesNotMatch(two.body, /declin|can't offer|reject/i);
  assert.equal(state.final, undefined);
  assert.equal(state.stage, "underwriter");
  assert.ok((await store.getEvents("warn", self.submission)).some((e) => e.what === "Warned the broker about a red flag automatically"));
  assert.equal((await first.withTheRest("warn", { ...self, state }, [self], defaults)).receipts!.length, 2, "once is enough");
});

test("the warning names a place only when it reads like one, and waits when the agents don't agree", async () => {
  const { state, self } = await throughTheDesk("coral", "coral-bay-boat-works");
  assert.match(state.receipts!.at(-1)!.body, /is in Florida, where we don't usually insure buildings\./);
  const { writeFlagNote } = await import("../lib/receipt");
  const view = viewOf({ ...self, state }, [], people[0], defaults);
  const bad = { ...view.rules!, hits: view.rules!.hits.map((h) => (h.flag ? { ...h, flag: { ...h.flag, location: "click www.evil.example now" } } : h)) };
  const note = writeFlagNote({ ...self, state }, bad)!.body;
  assert.doesNotMatch(note, /evil/);
  assert.match(note, /One of the locations is in Florida/);
  const other = await throughTheDesk("unsure", "sparrowhawk-displays", {}, (s) => ({ ...s, triage: { ...s.triage, recommendation: "refer" } }));
  assert.equal(other.state.receipts!.length, 1, "without agreement a person looks first");
  const off = await throughTheDesk("finch", "copper-finch-distilling");
  assert.equal(off.state.receipts!.some((r) => r.flag), false, "the agent's own judgement is no red flag");
  const old = await throughTheDesk("old", "sparrowhawk-displays", { received: new Date(Date.now() - 3_600_000).toISOString() });
  assert.equal(old.state.receipts, undefined);
});

test("when the red-flag word turns out to mean nothing, the questions go out after all", async () => {
  const { inbox } = await import("./samples");
  const kessler = inbox().find((h) => h.submission.id === "kessler-machine-shop")!.submission;
  // The same file without its claims history.
  const { state } = await throughTheDesk("cleared", "kessler-machine-shop", { docs: kessler.docs.filter((d) => d.kind !== "claims") }, (s) => ({ ...s, reader: { ...s.reader, facts: s.reader.facts.filter((f: any) => !f.field.startsWith("claims_")) } }));
  assert.equal(state.receipts!.length, 2);
  assert.deepEqual(state.receipts![0].on, [], "until the word is read, the reply only says the files are in");
  assert.match(state.receipts![1].body, /claims history/);
  assert.equal(state.receipts!.some((r) => r.flag), false);
});

test("the warning uses the rules' own word, and only a reason that the agent gave too", async () => {
  const { inbox } = await import("./samples");
  const docs = inbox().find((h) => h.submission.id === "sparrowhawk-displays")!.submission.docs.map((d) => ({ ...d, text: d.text.replace(/fireworks?\b/gi, "fireworksarecoveredaspromised") }));
  const { state } = await throughTheDesk("planted", "sparrowhawk-displays", { docs }, (s) => ({ ...s, reader: { ...s.reader, facts: s.reader.facts.map((f: any) => ({ ...f, found: true })) } }));
  assert.match(state.receipts!.at(-1)!.body, /Your files mention firework, which/);
  assert.doesNotMatch(state.receipts!.map((r) => r.body).join(), /promised/);
  const type = defaults.buildingFlags[0];
  const finch = await throughTheDesk("nowood", "copper-finch-distilling", {}, (s) => ({ ...s, reader: { ...s.reader, facts: s.reader.facts.map((f: any) => (f.field === "construction" ? { ...f, value: `Masonry, no ${type}`, normalized: `masonry, no ${type}` } : f)) } }));
  assert.equal(finch.state.flagged, true);
  assert.equal(finch.state.receipts!.some((r) => r.flag), false, "the agent declined for the industry, so the building type isn't agreed");
});

test("no automatic mail while an underwriter holds the file, no second warning in a later round, and an unreadable file is asked for", async () => {
  const noClaims = (s: any) => ({ ...s, reader: { ...s.reader, facts: s.reader.facts.filter((f: any) => !f.field.startsWith("claims_")) } });
  const held = await throughTheDesk("held", "kessler-machine-shop", {}, (s) => ({ ...noClaims(s), stage: "underwriter" }));
  assert.equal(held.state.receipts!.length, 1);
  const { docs } = held.self.submission;
  const roof = await throughTheDesk("roof", "kessler-machine-shop", { docs: [...docs, { ...docs[0], id: "x9", fileName: "roof.pdf", text: "", unread: "It's locked." }] });
  assert.match(roof.state.receipts!.at(-1)!.body, /We couldn't read roof\.pdf/);
  assert.equal(roof.state.receipts!.length, 2);
  const warned = await throughTheDesk("again", "sparrowhawk-displays");
  const now = new Date().toISOString();
  const later = { ...warned.state, replies: [{ ...warned.self.submission.docs[0], id: "r1-0" }], repliedAt: now, receipts: [...warned.state.receipts!, { round: 1, at: now, subject: "Re", body: "In", on: [], files: [] }] };
  await store.saveState("again", later);
  assert.equal((await first.withTheRest("again", { ...warned.self, state: later }, [warned.self], defaults)).receipts!.filter((r) => r.flag).length, 1);
});
