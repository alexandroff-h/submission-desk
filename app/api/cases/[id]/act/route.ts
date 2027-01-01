import { NextResponse } from "next/server";
import { Action, act } from "@/lib/actions";
import { loadCase, viewOf } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { changeCase } from "@/lib/store";
import { workspace } from "@/lib/workspace";

export const POST = (request: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const action = Action.safeParse(await request.json().catch(() => null));
    if (!action.success) return fail(action.error.issues[0]?.message ?? "Check what you typed.");
    const [ws, person, { id }] = await Promise.all([workspace(), currentPerson(), ctx.params]);
    const found = await changeCase(ws, id, async () => {
      const before = await loadCase(ws, id);
      if (before.self) await act(ws, before.self, before.all, person, action.data, before.settings, before.team);
      return Boolean(before.self);
    });
    if (!found) return fail("This submission doesn't exist any more.", 404);
    const { all, self, settings, team } = await loadCase(ws, id);
    return NextResponse.json(viewOf(self!, all, person, settings, team));
  });
