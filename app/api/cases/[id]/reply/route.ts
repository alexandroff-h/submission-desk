import { NextResponse } from "next/server";
import { addReply } from "@/lib/actions";
import { loadCase, viewOf } from "@/lib/case";
import { docsFrom, fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { workspace } from "@/lib/workspace";

export const POST = (request: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const form = await request.formData();
    const [ws, person, { id }] = await Promise.all([workspace(), currentPerson(), ctx.params]);
    const before = await loadCase(ws, id);
    if (!before.self) return fail("This submission doesn't exist any more.", 404);
    const { submission, state } = before.self;
    const docs = form.get("sample") && submission.sampleReply ? [submission.sampleReply] : await docsFrom(form, `reply${state.replies.length + 1}-`, "reply");
    if (!docs.length) return fail("Paste the broker's reply or add a file.");
    await addReply(ws, before.self, person, docs);
    const { all, self, settings } = await loadCase(ws, id);
    return NextResponse.json(viewOf(self!, all, person, settings));
  });
