import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { docsFrom, fail, guarded } from "@/lib/http";
import { addSubmission, loadAll } from "@/lib/store";
import { workspace } from "@/lib/workspace";

const Input = z.object({
  name: z.string().trim().min(2, "Add the broker's name.").max(80),
  firm: z.string().trim().min(2, "Add the broker's firm.").max(80),
  subject: z.string().trim().min(3, "Add the subject of the mail.").max(200),
});

export const POST = (request: Request) =>
  guarded(async () => {
    const form = await request.formData();
    const input = Input.safeParse(Object.fromEntries(["name", "firm", "subject"].map((k) => [k, String(form.get(k) ?? "")])));
    if (!input.success) return fail(input.error.issues[0].message, 400, String(input.error.issues[0].path[0]));
    const docs = await docsFrom(form, "", "note");
    if (!docs.length) return fail("Add at least one file or the broker's message.", 400, "note");
    const ws = await workspace();
    if ((await loadAll(ws)).length >= 40) return fail("This demo inbox is full. Start over to clear it.", 409);
    const { name, firm, subject } = input.data;
    const id = randomUUID();
    await addSubmission(ws, { id, received: new Date().toISOString(), broker: { name, firm }, subject, docs, sample: false });
    return NextResponse.json({ id });
  });
