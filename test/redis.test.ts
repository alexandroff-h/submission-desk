import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { inbox } from "./samples";

// A stand-in that speaks the few Redis-over-HTTP commands the store uses.
const data = new Map<string, any>();
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const [cmd, k, ...rest] = JSON.parse(raw) as any[];
    const list = () => (data.has(k) ? data.get(k) : (data.set(k, []), data.get(k)));
    const run: Record<string, () => unknown> = {
      GET: () => data.get(k) ?? null, SET: () => (rest.includes("NX") && data.has(k) ? null : (data.set(k, rest[0]), "OK")), RPUSH: () => list().push(rest[0]), LRANGE: () => data.get(k) ?? [],
      // The one script the store sends: add lines only when the list is as long as the caller thinks.
      EVAL: () => { const [, name, length, , ...items] = rest; const now = data.get(name) ?? []; return now.length === length ? (data.set(name, [...now, ...items]), 1) : 0; },
      EXPIRE: () => 1, INCRBY: () => (data.set(k, (data.get(k) ?? 0) + Number(rest[0])), data.get(k)), DEL: () => [k, ...rest].forEach((x) => data.delete(x)),
    };
    const ok = req.headers.authorization === "Bearer secret";
    res.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ result: ok ? run[cmd]() : null }));
  });
});
after(() => server.close());

test("the Redis store keeps state, the record and the daily limit", async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { KV_REST_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, KV_REST_API_TOKEN: "secret", MAX_STEPS_PER_DAY: "2" });
  const store = await import("../lib/store");
  const [{ submission, state }] = inbox();
  await store.saveState("a", { ...state, stage: "broker" });
  assert.equal((await store.getState("a", state.id)).stage, "broker");
  await store.addEvent("a", submission, { who: "Nora Pell", role: "underwriting assistant", what: "Did something", detail: null });
  const events = await store.getEvents("a", submission);
  assert.equal(events.length, 2);
  assert.equal(store.recordIntact(events), true);
  await Promise.all(["one", "two", "three"].map((what) => store.addEvent("a", submission, { who: "Nora Pell", role: "underwriting assistant", what, detail: null })));
  const all = await store.getEvents("a", submission);
  assert.deepEqual([all.length, store.recordIntact(all)], [5, true], "lines written at the same moment all stay");
  assert.deepEqual([await store.claimRun("a", "x"), await store.claimRun("a", "x")], [true, false]);
  await store.endRun("a", "x");
  assert.equal(await store.claimRun("a", "x"), true);
  await store.addSubmission("a", { ...submission, id: "own" });
  assert.equal((await store.loadAll("a")).length, inbox().length + 1);
  assert.deepEqual([await store.stepAllowed(), await store.stepAllowed(), await store.stepAllowed()], [true, true, false]);
  await store.resetWorkspace("a");
  assert.equal((await store.loadAll("a")).length, inbox().length);
});
