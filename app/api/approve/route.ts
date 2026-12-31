import { NextResponse } from "next/server";
import { z } from "zod";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { changeSettings, saveSettings } from "@/lib/store";
import { version } from "@/lib/version";
import { workspace } from "@/lib/workspace";

/** A person approves the agents: the model and the three instructions, as tested with the starting rules. Each rule change has its own approval. */
export const POST = (request: Request) =>
  guarded(async () => {
    const [ws, person] = await Promise.all([workspace(), currentPerson()]);
    if (person.role !== "chief") return fail("Only the Chief Underwriting Officer can approve the agents.", 403);
    const input = z.object({ version: z.string() }).safeParse(await request.json().catch(() => null));
    if (!input.success || input.data.version !== version) return fail("The agents changed since you looked. Reload the page.", 409);
    await changeSettings(ws, async (saved) => {
      const approvals = saved.approvals ?? [];
      if (!approvals.some((a) => a.version === version)) await saveSettings(ws, { ...saved, approvals: [{ version, who: person.name, at: new Date().toISOString() }, ...approvals] });
    });
    return NextResponse.json({ ok: true });
  });
