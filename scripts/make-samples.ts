/**
 * Makes the sample files (real PDFs and spreadsheets) in public/samples and
 * reads them back with the app's own reader: the inbox into samples/data.json,
 * and the mail that a visitor can send into samples/mail.json.
 * Run it after a change here: npm run samples
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import PDFDocument from "pdfkit";
import writeExcelFile from "write-excel-file/node";
import { readFile, sha256 } from "../lib/documents";
import type { Doc, Submission } from "../lib/types";

type Loc = { town: string; address: string; built: number | null; area: number; construction: string; sprinklers: string; building: number; contents: number; income: number };
type Spec = {
  id: string; hoursAgo: number; broker: { name: string; firm: string }; subject: string; note: string;
  insured: string; operations: string; start: string; revenue: number; staff: number; limit: number; claimsLine: string; claimsIssued?: string; formBuildings?: number;
  locations: Loc[]; claims: { date: string; cause: string; paid: number }[] | null; claimsInsurer: string;
  /** It isn't in the inbox. A visitor sends it from the test page. Its application is a fillable form. */
  mail?: true;
  /** claims: a claims history comes with it. */
  reply?: { text: string; claims?: { date: string; cause: string; paid: number }[] };
};
const usd = (n: number) => "$" + n.toLocaleString("en-US");

const specs: Spec[] = [
  {
    id: "kessler-machine-shop", hoursAgo: 2, broker: { name: "Lena Fitch", firm: "Orchard Risk" }, subject: "Kessler Machine Shop, please quote",
    note: `Hello,

Please quote Kessler Machine Shop LLC for property and general liability from 15 February 2027. They cut and finish steel parts for farm equipment and have been in the same building since it opened in 1996.

There are no fireworks or explosives on site, only cutting oil. One small claim in 2024, long closed. The application, the schedule and the claims history are attached.

Best regards,
Lena Fitch
Orchard Risk`,
    insured: "Kessler Machine Shop LLC", operations: "Precision machining of steel parts", start: "02/15/2027", revenue: 9_800_000, staff: 52, limit: 1_000_000, claimsLine: "1",
    locations: [{ town: "Dayton", address: "640 Harvest Avenue, Dayton, OH", built: 1996, area: 38_000, construction: "Steel frame", sprinklers: "Yes", building: 3_200_000, contents: 2_400_000, income: 700_000 }],
    claims: [{ date: "05/11/2024", cause: "Wind damage to roof", paid: 12_600 }], claimsInsurer: "Bramwell Mutual",
  },
  {
    id: "ridgeway-foods", hoursAgo: 5, broker: { name: "Paul Denner", firm: "Carrow Partners" }, subject: "New submission: Ridgeway Foods",
    note: `Hi team,

New one for you. Ridgeway Foods Inc packs dry goods, mainly oats, rice and flour, at two sites in Ohio. Good management, clean sites. I walked both in November.

Application and schedule attached. The claims history will follow, as their current insurer is being slow. The owner tells me there's nothing much to worry about.

They need cover in place for 1 February 2027, so a quick answer would really help.

Paul Denner
Carrow Partners`,
    insured: "Ridgeway Foods Inc", operations: "Packing of dry foods", start: "02/01/2027", revenue: 22_000_000, staff: 118, limit: 1_000_000, claimsLine: "To follow",
    locations: [
      { town: "Toledo", address: "1500 Canal Road, Toledo, OH", built: 2001, area: 54_000, construction: "Masonry", sprinklers: "Yes", building: 3_900_000, contents: 2_200_000, income: 800_000 },
      { town: "Lima", address: "88 Elm Industrial Park, Lima, OH", built: 2009, area: 21_000, construction: "Steel frame", sprinklers: "Yes", building: 1_400_000, contents: 600_000, income: 200_000 },
    ],
    claims: null, claimsInsurer: "Bramwell Mutual",
    reply: { text: "Hi, the claims history from Bramwell Mutual is attached. Two claims in five years, both closed. Paul", claims: [{ date: "03/02/2023", cause: "Burst pipe, Toledo", paid: 22_900 }, { date: "09/19/2025", cause: "Forklift damage to a door, Lima", paid: 8_500 }] },
  },
  {
    id: "tolland-furniture", hoursAgo: 8, broker: { name: "Grace Odum", firm: "Pike and Lowe" }, subject: "New business: Tolland Furniture",
    note: `Hi,

Tolland Furniture Co are unhappy with their renewal and have asked us to go to market. They build dining tables at a plant in Mansfield and keep finished stock in a warehouse in Ashland.

Both buildings are fully sprinklered and well kept. One water claim in 2023, paid at $18,400, and the pipe has been replaced.

Their current cover ends on 1 March 2027.

Best,
Grace Odum
Pike and Lowe`,
    insured: "Tolland Furniture Co", operations: "Furniture manufacturing and storage", start: "03/01/2027", revenue: 14_500_000, staff: 83, limit: 1_000_000, claimsLine: "1", formBuildings: 5_400_000,
    locations: [
      { town: "Mansfield", address: "27 Mill Street, Mansfield, OH", built: 1988, area: 47_000, construction: "Steel frame", sprinklers: "Yes", building: 2_600_000, contents: 1_700_000, income: 500_000 },
      { town: "Ashland", address: "310 Siding Lane, Ashland, OH", built: 1979, area: 36_000, construction: "Steel frame", sprinklers: "No", building: 1_900_000, contents: 1_100_000, income: 200_000 },
    ],
    claims: [{ date: "08/14/2023", cause: "Water damage, Mansfield", paid: 18_400 }], claimsInsurer: "Northfold Insurance",
  },
  {
    id: "sparrowhawk-displays", hoursAgo: 22, broker: { name: "Dev Marlin", firm: "Westmere Insurance" }, subject: "Sparrowhawk Displays, small one but easy",
    note: `Hi there,

Easy one for you. Sparrowhawk Displays LLC supplies equipment and consumables for outdoor events and wants property and liability cover for its storage unit from 1 February 2027.

Modern building, sprinklers throughout, no claims in five years. The values are modest. Everything is attached.

Cheers,
Dev Marlin
Westmere Insurance`,
    insured: "Sparrowhawk Displays LLC", operations: "Event supplies. Storage and packing of display fireworks, April to September", start: "02/01/2027", revenue: 2_100_000, staff: 9, limit: 1_000_000, claimsLine: "None",
    locations: [{ town: "Newark", address: "901 Quarry Spur, Newark, OH", built: 2012, area: 7_500, construction: "Reinforced concrete", sprinklers: "Yes", building: 1_100_000, contents: 520_000, income: 150_000 }],
    claims: [], claimsInsurer: "Northfold Insurance",
  },
  {
    id: "lanternhill-party-supply", hoursAgo: 7, broker: { name: "Lena Fitch", firm: "Orchard Risk" }, subject: "New submission: Lanternhill Party Supply",
    note: `Hello,

Lanternhill Party Supply LLC sells party goods to shops across Indiana from one warehouse in Fort Wayne. Please quote property and general liability from 1 March 2027.

Their busiest weeks are before the Fourth of July, when the towns around them hold their fireworks nights. The rest of the year is steady.

One small claim in five years, closed. The application, the schedule and the claims history are attached.

Best regards,
Lena Fitch
Orchard Risk`,
    insured: "Lanternhill Party Supply LLC", operations: "Wholesale of party supplies and seasonal goods", start: "03/01/2027", revenue: 5_300_000, staff: 24, limit: 1_000_000, claimsLine: "1",
    locations: [{ town: "Fort Wayne", address: "415 Coliseum Court, Fort Wayne, IN", built: 2003, area: 26_000, construction: "Masonry", sprinklers: "Yes", building: 2_300_000, contents: 1_250_000, income: 400_000 }],
    claims: [{ date: "02/20/2023", cause: "Water damage, burst pipe", paid: 9_400 }], claimsInsurer: "Northfold Insurance",
    reply: { text: "Hello, no, they don't make, sell, store or use fireworks. They sell paper lanterns, tableware and balloons. The towns buy their fireworks from someone else. Lena" },
  },
  {
    id: "orrin-cold-storage-halden", hoursAgo: 27, broker: { name: "Marta Quill", firm: "Halden Brokerage" }, subject: "New submission: Orrin Cold Storage",
    note: `Hi team,

Please find a new submission for Orrin Cold Storage LLC, a refrigerated warehouse on the Cleveland docks that serves grocers and restaurants.

No claims in the last five years. Cover to start on 15 February 2027 please.

Thanks,
Marta Quill
Halden Brokerage`,
    insured: "Orrin Cold Storage LLC", operations: "Refrigerated storage of food", start: "02/15/2027", revenue: 6_400_000, staff: 31, limit: 1_000_000, claimsLine: "None",
    locations: [{ town: "Cleveland", address: "2210 Dock Street, Cleveland, OH", built: 2005, area: 41_000, construction: "Insulated steel panel", sprinklers: "Yes", building: 4_600_000, contents: 2_100_000, income: 900_000 }],
    claims: [], claimsInsurer: "Bramwell Mutual",
  },
  {
    id: "orrin-cold-storage-pike", hoursAgo: 3, broker: { name: "Grace Odum", firm: "Pike and Lowe" }, subject: "Orrin Cold Storage, we look after this account now",
    note: `Hi,

We're now looking after Orrin Cold Storage and would like your best terms from 15 February 2027. It's one refrigerated warehouse on Dock Street in Cleveland, sprinklers throughout.

Clean record, no claims in five years.

Best,
Grace Odum
Pike and Lowe`,
    insured: "Orrin Cold Storage", operations: "Cold storage warehouse", start: "02/15/2027", revenue: 6_400_000, staff: 31, limit: 1_000_000, claimsLine: "None",
    locations: [{ town: "Cleveland", address: "2210 Dock St, Cleveland, OH", built: 2005, area: 41_000, construction: "Insulated steel panel", sprinklers: "Yes", building: 4_600_000, contents: 1_600_000, income: 900_000 }],
    claims: [], claimsInsurer: "Bramwell Mutual",
  },
  {
    id: "delmar-print-works", hoursAgo: 30, broker: { name: "Marta Quill", firm: "Halden Brokerage" }, subject: "New submission: Delmar Print Works",
    note: `Hi team,

Delmar Print Works Inc prints packaging and catalogues at three sites in Ohio. They'd like one policy for all three, property and general liability, with cover from 1 March 2027.

One claim in five years, for water damage. The schedule is their own spreadsheet, so shout if anything is unclear.

Thanks,
Marta Quill
Halden Brokerage`,
    insured: "Delmar Print Works Inc", operations: "Commercial printing", start: "03/01/2027", revenue: 31_000_000, staff: 204, limit: 2_000_000, claimsLine: "1",
    locations: [
      { town: "Dayton", address: "1180 Keowee Street, Dayton, OH", built: 1991, area: 88_000, construction: "Masonry", sprinklers: "Yes", building: 4_100_000, contents: 2_300_000, income: 800_000 },
      { town: "Toledo", address: "45 Lagrange Road, Toledo, OH", built: 1987, area: 71_000, construction: "Steel frame", sprinklers: "Yes", building: 3_500_000, contents: 1_900_000, income: 700_000 },
      { town: "Akron", address: "702 Furnace Street, Akron, OH", built: null, area: 60_000, construction: "Masonry", sprinklers: "Yes", building: 2_900_000, contents: 1_600_000, income: 600_000 },
    ],
    claims: [{ date: "11/03/2022", cause: "Water damage, Toledo", paid: 46_200 }], claimsInsurer: "Northfold Insurance",
  },
  {
    id: "lakefront-self-storage", hoursAgo: 11, broker: { name: "Dev Marlin", firm: "Westmere Insurance" }, subject: "Submission: Lakefront Self Storage",
    note: `Hi there,

Lakefront Self Storage LLC rents out storage units on one site in Sandusky. They'd like property and general liability from 1 March 2027.

One small claim. I've attached the same claims history we used in the summer, so everything should be there.

Cheers,
Dev Marlin
Westmere Insurance`,
    insured: "Lakefront Self Storage LLC", operations: "Self storage units", start: "03/01/2027", revenue: 1_900_000, staff: 6, limit: 1_000_000, claimsLine: "1", claimsIssued: "07/20/2026",
    locations: [{ town: "Sandusky", address: "415 Harbor Road, Sandusky, OH", built: 2003, area: 58_000, construction: "Steel frame", sprinklers: "Yes", building: 4_300_000, contents: 300_000, income: 600_000 }],
    claims: [{ date: "02/09/2024", cause: "Vehicle hit a gate", paid: 6_900 }], claimsInsurer: "Bramwell Mutual",
  },
  {
    id: "benning-hotels", hoursAgo: 20, broker: { name: "Paul Denner", firm: "Carrow Partners" }, subject: "Fwd: Benning Hotels, property and GL",
    note: `Hi team,

Benning Hotels Inc runs three hotels in Ohio, Kentucky and Michigan. They want property and general liability from 1 April 2027.

It's a big one, I know. All three are sprinklered and the claims are light. Everything is attached.

Paul Denner
Carrow Partners`,
    insured: "Benning Hotels Inc", operations: "Hotels", start: "04/01/2027", revenue: 41_000_000, staff: 390, limit: 2_000_000, claimsLine: "2",
    locations: [
      { town: "Columbus", address: "200 Summit Street, Columbus, OH", built: 2006, area: 142_000, construction: "Reinforced concrete", sprinklers: "Yes", building: 19_500_000, contents: 2_800_000, income: 3_100_000 },
      { town: "Louisville", address: "75 River Walk, Louisville, KY", built: 1999, area: 118_000, construction: "Masonry", sprinklers: "Yes", building: 15_200_000, contents: 2_100_000, income: 2_400_000 },
      { town: "Lansing", address: "1010 Capitol Avenue, Lansing, MI", built: 2011, area: 96_000, construction: "Steel frame", sprinklers: "Yes", building: 12_900_000, contents: 1_900_000, income: 2_300_000 },
    ],
    claims: [{ date: "01/17/2023", cause: "Frozen pipe, Lansing", paid: 38_500 }, { date: "06/02/2025", cause: "Guest slipped, Columbus", paid: 21_000 }], claimsInsurer: "Northfold Insurance",
  },
  {
    id: "coral-bay-boat-works", hoursAgo: 14, broker: { name: "Lena Fitch", firm: "Orchard Risk" }, subject: "Coral Bay Boat Works, new business",
    note: `Hello,

Coral Bay Boat Works LLC assembles small aluminum fishing boats in one building in Tampa. They want property and general liability from 1 March 2027.

I know most of your business is further north, but it's a tidy account with no claims, so I thought I'd try. Everything is attached.

Best regards,
Lena Fitch
Orchard Risk`,
    insured: "Coral Bay Boat Works LLC", operations: "Assembly of small aluminum boats", start: "03/01/2027", revenue: 7_300_000, staff: 44, limit: 1_000_000, claimsLine: "None",
    locations: [{ town: "Tampa", address: "3400 Causeway Boulevard, Tampa, FL", built: 2008, area: 32_000, construction: "Steel frame", sprinklers: "Yes", building: 3_600_000, contents: 1_500_000, income: 500_000 }],
    claims: [], claimsInsurer: "Bramwell Mutual",
  },
  {
    id: "copper-finch-distilling", hoursAgo: 17, broker: { name: "Grace Odum", firm: "Pike and Lowe" }, subject: "New submission: Copper Finch Distilling",
    note: `Hi,

Copper Finch Distilling Co makes small-batch whiskey and gin in Covington. They need property and general liability from 15 March 2027.

The still house is modern and sprinklered, and there have been no claims in five years. The barrels are kept in the same building. Everything is attached.

Best,
Grace Odum
Pike and Lowe`,
    insured: "Copper Finch Distilling Co", operations: "Distilling and barrel ageing of whiskey and gin", start: "03/15/2027", revenue: 5_200_000, staff: 23, limit: 1_000_000, claimsLine: "None",
    locations: [{ town: "Covington", address: "58 Cooper Row, Covington, KY", built: 2014, area: 18_500, construction: "Masonry", sprinklers: "Yes", building: 2_700_000, contents: 1_900_000, income: 600_000 }],
    claims: [], claimsInsurer: "Northfold Insurance",
  },
  {
    id: "marlow-bakery", mail: true, hoursAgo: 0, broker: { name: "Paul Denner", firm: "Carrow Partners" }, subject: "Marlow Street Bakery, new submission",
    note: `Hi team,

Marlow Street Bakery Inc bakes bread for shops and cafes around Columbus. They bought a second building in Akron last spring and want property and general liability for both from 1 March 2027.

The application and their schedule are attached. I'm at my desk until five if you need anything.

Paul Denner
Carrow Partners`,
    insured: "Marlow Street Bakery Inc", operations: "Baking of bread for shops and cafes", start: "03/01/2027", revenue: 8_600_000, staff: 64, limit: 1_000_000, claimsLine: "", formBuildings: 3_900_000,
    locations: [
      { town: "Columbus", address: "1420 Marlow Street, Columbus, OH", built: 1998, area: 31_000, construction: "Masonry", sprinklers: "Yes", building: 2_400_000, contents: 1_500_000, income: 500_000 },
      { town: "Akron", address: "66 Canal Court, Akron, OH", built: null, area: 17_500, construction: "Steel frame", sprinklers: "Yes", building: 1_200_000, contents: 700_000, income: 200_000 },
    ],
    claims: null, claimsInsurer: "Bramwell Mutual",
    reply: { text: "Hi, that was quick. The claims history from Bramwell Mutual is attached.\nThe Akron building was built in 2004.\nThe schedule is right: the buildings are worth $3,600,000 together.\nPaul", claims: [{ date: "08/22/2024", cause: "Oven fire, Columbus", paid: 18_700 }] },
  },
];

const value = (l: Loc) => l.building + l.contents + l.income;
const sum = (s: Spec, k: "building" | "contents" | "income") => s.locations.reduce((n, l) => n + l[k], 0);
/** Five years up to the day it was issued. */
const period = (issued: string) => `${issued.slice(0, 6)}${Number(issued.slice(6)) - 5} to ${issued}`;
const total = (s: Spec) => s.locations.reduce((n, l) => n + value(l), 0);

function pdf(title: string, rows: [string, string][], foot: string, table?: string[][]) {
  return new Promise<Buffer>((done) => {
    // A fixed date, so the files stay the same from run to run.
    const doc = new PDFDocument({ size: "LETTER", margin: 56, info: { Title: title, CreationDate: new Date("2026-12-30T09:00:00Z") } });
    const parts: Buffer[] = [];
    doc.on("data", (d) => parts.push(d));
    doc.on("end", () => done(Buffer.concat(parts)));
    doc.font("Helvetica-Bold").fontSize(17).text(title, 56, 56);
    let y = 100;
    for (const [k, v] of rows) {
      doc.font("Helvetica").fontSize(10).fillColor("#555").text(k, 56, y, { lineBreak: false });
      doc.fillColor("#000").fontSize(11).text(v, 230, y - 1, { lineBreak: false });
      doc.moveTo(56, y + 16).lineTo(556, y + 16).lineWidth(0.5).strokeColor("#bbb").stroke();
      y += 25;
    }
    for (const [i, r] of (table ?? []).entries()) {
      doc.font(i === 0 ? "Helvetica-Bold" : "Helvetica").fontSize(10.5);
      r.forEach((c, x) => doc.text(c, [56, 170, 430][x], y + 12, { lineBreak: false }));
      y += 22;
    }
    doc.font("Helvetica").fontSize(9).fillColor("#555").text(foot, 56, y + 30, { width: 480 });
    doc.end();
  });
}

/** A standard form, filled in on a computer: what was typed and ticked sits in form fields, not in the text of the page. */
function fillable(s: Spec) {
  return new Promise<Buffer>((done) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 48, info: { Title: "Commercial insurance application", CreationDate: new Date("2026-12-30T09:00:00Z") } });
    const parts: Buffer[] = [];
    doc.on("data", (d) => parts.push(d));
    doc.on("end", () => done(Buffer.concat(parts)));
    doc.font("Helvetica-Bold").fontSize(15).text("Commercial insurance application", 48, 48);
    doc.font("Helvetica");
    doc.initForm();
    const box = (name: string, label: string, v: string, x: number, y: number, w: number) => {
      doc.rect(x, y, w, 34).lineWidth(0.5).strokeColor("#888").stroke();
      doc.fontSize(7).fillColor("#333").text(label, x + 4, y + 3, { lineBreak: false });
      doc.formText(name, x + 2, y + 13, w - 4, 18, { value: v, fontSize: 10 });
    };
    const tick = (name: string, label: string, on: boolean, x: number, y: number) => {
      doc.formCheckbox(name, x, y, 10, 10, on ? { value: "Yes", defaultValue: "Yes" } as never : {});
      doc.fontSize(9).fillColor("#000").text(label, x + 15, y + 1, { lineBreak: false });
    };
    box("insured", "Named insured", s.insured, 48, 84, 300);
    box("start", "Proposed effective date", s.start, 348, 84, 216);
    box("business", "Description of operations", s.operations, 48, 118, 516);
    box("broker", "Agency", s.broker.firm, 48, 152, 300);
    box("staff", "Full-time employees", String(s.staff), 348, 152, 216);
    doc.fontSize(9).fillColor("#000").text("Lines of business", 48, 200, { lineBreak: false });
    tick("property", "Property", true, 48, 216);
    tick("liability", "General liability", true, 150, 216);
    tick("auto", "Business auto", false, 270, 216);
    tick("umbrella", "Umbrella", false, 380, 216);
    box("revenue", "Annual revenue", usd(s.revenue), 48, 244, 172);
    box("limit", "Limit per occurrence", usd(s.limit), 220, 244, 172);
    box("sites", "Number of premises", String(s.locations.length), 392, 244, 172);
    box("buildings", "Buildings, total value", usd(s.formBuildings ?? sum(s, "building")), 48, 278, 258);
    box("tiv", "Total insured value", usd(total(s)), 306, 278, 258);
    box("claims", "Claims in the last five years", s.claimsLine, 48, 312, 516);
    doc.fontSize(8).fillColor("#555").text("Made-up document for a demonstration. Not a real business or broker.", 48, 370, { lineBreak: false });
    doc.end();
  });
}

const claimsPdf = (s: Spec, claims: { date: string; cause: string; paid: number }[]) =>
  pdf(
    "Claims history",
    [["Issued by", s.claimsInsurer], ["Policyholder", s.insured], ["Issued on", s.claimsIssued ?? "12/15/2026"], ["Period", period(s.claimsIssued ?? "12/15/2026")], ["Number of claims", String(claims.length)], ["Total paid", usd(claims.reduce((n, c) => n + c.paid, 0))]],
    "Made-up document for a demonstration. Not a real insurer or policyholder.",
    claims.length ? [["Date", "Cause", "Paid"], ...claims.map((c) => [c.date, c.cause, usd(c.paid)])] : [["No claims reported in this period."]],
  );

rmSync("public/samples", { recursive: true, force: true });
const out: (Omit<Submission, "received"> & { hoursAgo: number })[] = [];

for (const s of specs) {
  const dir = `public/samples/${s.id}`;
  mkdirSync(dir, { recursive: true });
  const files: [string, Buffer][] = [
    ["application.pdf", s.mail ? await fillable(s) : await pdf("Commercial insurance application", [["Insured", s.insured], ["Business", s.operations], ["Cover requested", "Property and general liability"], ["Cover starts", s.start], ["Number of locations", String(s.locations.length)], ["Buildings, total value", usd(s.formBuildings ?? sum(s, "building"))], ["Total insured value", usd(total(s))], ["Yearly revenue", usd(s.revenue)], ["Employees", String(s.staff)], ["Liability limit, per claim", usd(s.limit)], ["Claims in the last five years", s.claimsLine], ["Broker", `${s.broker.name}, ${s.broker.firm}`]], "Made-up document for a demonstration. Not a real business or broker.")],
  ];
  const header = ["Location", "Address", "Year built", "Floor area, sq ft", "Construction", "Sprinklers", "Building", "Contents", "Lost income", "Total"];
  const cell = (v: string | number | null) => (v === null ? null : typeof v === "number" ? { value: v, type: Number } : { value: v, type: String });
  const sheet = [header.map((h) => ({ value: h, type: String, fontWeight: "bold" as const })), ...s.locations.map((l) => [l.town, l.address, l.built, l.area, l.construction, l.sprinklers, l.building, l.contents, l.income, value(l)].map(cell)), ["Total", null, null, null, null, null, sum(s, "building"), sum(s, "contents"), sum(s, "income"), total(s)].map(cell)];
  files.push(["locations-and-values.xlsx", await writeExcelFile(sheet as never, { sheet: "Schedule" }).toBuffer()]);
  if (s.claims) files.push(["claims-history.pdf", await claimsPdf(s, s.claims)]);

  const docs: Doc[] = [{ id: "note", kind: "note", fileName: "Email", text: s.note, sha256: sha256(s.note) }];
  for (const [name, data] of files) {
    writeFileSync(`${dir}/${name}`, data);
    docs.push({ ...(await readFile(name, new Uint8Array(readFileSync(`${dir}/${name}`)), name.startsWith("app") ? "application" : name.startsWith("loc") ? "schedule" : "claims")), url: `/samples/${s.id}/${name}` });
  }
  let sampleReply: Doc | undefined;
  if (s.reply && !s.reply.claims) sampleReply = { id: "reply-1", kind: "reply", fileName: "Email", text: s.reply.text, sha256: sha256(s.reply.text) };
  else if (s.reply?.claims) {
    const data = await claimsPdf(s, s.reply.claims);
    writeFileSync(`${dir}/reply-claims-history.pdf`, data);
    const read = await readFile("reply-claims-history.pdf", new Uint8Array(data), "reply-1");
    sampleReply = { ...read, kind: "reply", text: `${s.reply.text}\n\n${read.text}`, url: `/samples/${s.id}/reply-claims-history.pdf` };
  }
  if (s.mail) {
    writeFileSync("samples/mail.json", JSON.stringify({ id: s.id, broker: s.broker, subject: s.subject, docs, sampleReply }, null, 1));
    continue;
  }
  out.push({ id: s.id, hoursAgo: s.hoursAgo, broker: s.broker, subject: s.subject, docs, sample: true, sampleReply });
}
writeFileSync("samples/data.json", JSON.stringify(out, null, 1));
console.log(out.map((o) => `${o.id}: ${o.docs.map((d) => d.kind).join(", ")}`).join("\n"));
