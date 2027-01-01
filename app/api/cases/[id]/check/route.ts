import { NextResponse } from "next/server";
import { askPerson } from "@/lib/actions";
import { loadCase } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { changeCase, handOut } from "@/lib/store";
import { workspace } from "@/lib/workspace";

/** The broker asks for a person. In a rollout the link in the mail carries a signed key. Here it works in the visitor's own browser. */
export const POST = (request: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const [ws, { id }, body] = await Promise.all([workspace(), ctx.params, request.json().catch(() => null)]);
    const text = String(body?.text ?? "").trim().slice(0, 1000);
    const found = await handOut(ws, () =>
      changeCase(ws, id, async () => {
        const { self, all, settings, team } = await loadCase(ws, id);
        if (self) await askPerson(ws, self, all, text, settings, team);
        return Boolean(self);
      }),
    );
    return found ? NextResponse.json({ ok: true }) : fail("We can't find this submission any more.", 404);
  });
