import { NextResponse } from "next/server";
import { docsOf } from "@/lib/agents";
import { loadCase } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { getEvents, recordIntact } from "@/lib/store";
import { workspace } from "@/lib/workspace";

/** The whole record of one submission as a file. */
export const GET = (_: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const ws = await workspace();
    const { self } = await loadCase(ws, (await ctx.params).id);
    if (!self) return fail("This submission doesn't exist any more.", 404);
    const events = await getEvents(ws, self.submission);
    const { id, received, broker, subject } = self.submission;
    return new NextResponse(JSON.stringify({ id, received, broker, subject, unchangedSinceWritten: recordIntact(events), events, documents: docsOf(self) }, null, 2), {
      headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="record-${id}.json"` },
    });
  });
