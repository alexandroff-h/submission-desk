import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { docsFrom, fail, finishLater, guarded, type Later } from "@/lib/http";
import { addSubmission, loadAll } from "@/lib/store";
import type { Doc, Submission } from "@/lib/types";
import inbox from "@/samples/data.json";
import sampleMail from "@/samples/mail.json";
import { workspace } from "@/lib/workspace";

const Input = z.object({
  name: z.string().trim().min(2, "Add the broker's name.").max(80),
  firm: z.string().trim().min(2, "Add the broker's firm.").max(80),
  subject: z.string().trim().min(3, "Add the subject of the mail.").max(200),
});

/** A scan is typed out after the answer, and that can take a while. */
export const maxDuration = 300;

export const POST = (request: Request) =>
  guarded(async () => {
    const received = new Date().toISOString();
    const form = await request.formData();
    const id = randomUUID();
    const ws = await workspace();
    // Before anything is read, because reading a scan costs money.
    if ((await loadAll(ws)).length >= 40) return fail("This demo inbox is full. Start over to clear it.", 409);
    const add = async (s: Omit<Submission, "id" | "received">) => {
      await addSubmission(ws, { ...s, id, received });
      return NextResponse.json({ id });
    };
    if (form.get("sample")) return add({ ...sampleMail, docs: sampleMail.docs as Doc[], sampleReply: sampleMail.sampleReply as Doc, sampleKey: sampleMail.id, sample: true });
    if (form.get("flagged")) {
      const { hoursAgo: _, id: sampleKey, ...s } = inbox.find((x) => x.id === "sparrowhawk-displays")!;
      return add({ ...(s as Omit<Submission, "id" | "received">), sampleKey, sample: true });
    }
    const input = Input.safeParse(Object.fromEntries(["name", "firm", "subject"].map((k) => [k, String(form.get(k) ?? "")])));
    if (!input.success) return fail(input.error.issues[0].message, 400, String(input.error.issues[0].path[0]));
    const later: Later = [];
    const docs = await docsFrom(ws, form, "", "note", later, id);
    finishLater(ws, id, later);
    if (!docs.length) return fail("Add at least one file or the broker's message.", 400, "note");
    const { name, firm, subject } = input.data;
    return add({ broker: { name, firm }, subject, docs, sample: false });
  });
