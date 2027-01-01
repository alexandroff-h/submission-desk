import { NextResponse } from "next/server";
import type { Person } from "@/config/client";
import { ActionError, addReply, canAddReply, disagree } from "@/lib/actions";
import { agentMode } from "@/lib/agents";
import { loadCase, viewOf } from "@/lib/case";
import { docsFrom, fail, finishLater, guarded, type Later } from "@/lib/http";
import { newestRound } from "@/lib/facts";
import { currentPerson } from "@/lib/person";
import { changeCase, dropOriginals, getState } from "@/lib/store";
import { workspace } from "@/lib/workspace";

/** A scan is typed out after the answer, and that can take a while. */
export const maxDuration = 300;

async function answer(ws: string, id: string, person: Person) {
  const { all, self, settings, team } = await loadCase(ws, id);
  return NextResponse.json(viewOf(self!, all, person, settings, team));
}

export const POST = (request: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const form = await request.formData();
    const [ws, person, { id }] = await Promise.all([workspace(), currentPerson(), ctx.params]);
    const before = await loadCase(ws, id);
    if (!before.self) return fail("This submission doesn't exist any more.", 404);
    const { submission, state } = before.self;
    // After a decline, what the broker writes asks for a second look.
    if (state.stage === "closed" && state.final?.decision === "decline") {
      const note = String(form.get("note") ?? "").trim();
      if (note.length < 8 || note.length > 5000) return fail("Write what the broker says.");
      await changeCase(ws, id, async () => {
        const now = await loadCase(ws, id);
        await disagree(ws, now.self!, now.all, note, now.settings, now.team);
      });
      return answer(ws, id, person);
    }
    canAddReply(state);
    const sample = form.get("sample") ? submission.sampleReply : undefined;
    // The agents would stop at a reply they can't read, with the earlier answers gone.
    if (!sample && agentMode() === "recorded") return fail("To read a reply that you write, the agents need an API key. Without one, only a sample reply works.");
    const later: Later = [];
    const docs = sample ? [sample] : await docsFrom(ws, form, `reply${newestRound(state.replies) + 1}-`, "reply", later, id);
    if (!docs.length) return fail("Paste the broker's reply or add a file.");
    try {
      // Reading the files took a moment, so this takes the file as it is now.
      await changeCase(ws, id, async () => addReply(ws, { submission, state: await getState(ws, id) }, docs));
    } catch (e) {
      // Another reply came first, so nothing points at these files. After any other error the reply can be in already.
      if (e instanceof ActionError) await dropOriginals(ws, docs.flatMap((d) => d.kept ?? []));
      else finishLater(ws, id, later);
      throw e;
    }
    finishLater(ws, id, later);
    return answer(ws, id, person);
  });
