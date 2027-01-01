import { NextResponse } from "next/server";
import { z } from "zod";
import { act, ActionError } from "@/lib/actions";
import { flagReason } from "@/lib/advice";
import { viewOf } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { changeCase, getSettings, getState, loadAll } from "@/lib/store";
import { workspace } from "@/lib/workspace";

const Input = z.object({ ids: z.array(z.string()).min(1).max(40) });

/** One press by an underwriter confirms several red-flag declines. Each still gets its own record, with that person's name. */
export const POST = (request: Request) =>
  guarded(async () => {
    const input = Input.safeParse(await request.json().catch(() => null));
    if (!input.success) return fail("Nothing to confirm.");
    const [ws, person] = await Promise.all([workspace(), currentPerson()]);
    const [all, { settings, team }] = await Promise.all([loadAll(ws), getSettings(ws)]);
    let done = 0;
    for (const id of input.data.ids) {
      const held = all.find((h) => h.submission.id === id);
      if (!held) continue;
      await changeCase(ws, id, async () => {
        const self = { ...held, state: await getState(ws, id) };
        const view = viewOf(self, all.map((h) => (h === held ? self : h)), person, settings, team);
        if (!view.flagged || !view.mine) return;
        await act(ws, self, all, person, { type: "decide", decision: "decline", reason: flagReason(view.rules) }, settings, team, true);
        done++;
      });
    }
    if (!done) throw new ActionError("These files have changed. Open them one by one.");
    return NextResponse.json({ done });
  });
