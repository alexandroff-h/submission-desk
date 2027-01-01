import { NextResponse } from "next/server";
import { z } from "zod";
import { roles, roleTitle, type Member } from "@/config/client";
import { shareOut } from "@/lib/actions";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { changeSettings, handOut, loadAll, saveSettings } from "@/lib/store";
import { workspace } from "@/lib/workspace";

const Input = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), name: z.string().trim().min(2, "Add a name.").max(60, "Use a shorter name."), role: z.enum(roles, "Choose a role.") }),
  z.object({ type: z.literal("away"), id: z.string(), away: z.boolean() }),
  z.object({ type: z.literal("remove"), id: z.string() }),
]);
const MOST = 40;

/** Changes who works here. Files of someone who is away or has left go to colleagues in the same role. */
export const POST = (request: Request) =>
  guarded(async () => {
    const [ws, person] = await Promise.all([workspace(), currentPerson()]);
    if (person.role !== "chief") return fail("Only the Chief Underwriting Officer can change the team.", 403);
    const input = Input.safeParse(await request.json().catch(() => null));
    if (!input.success) return fail(input.error.issues[0]?.message ?? "Check what you typed.", 400, String(input.error.issues[0]?.path[0] ?? ""));
    const a = input.data;
    const done = await changeSettings(ws, async ({ team, ...saved }): Promise<{ error: string } | { team: Member[]; left?: Member }> => {
      const one = a.type === "add" ? undefined : team.find((p) => p.id === a.id);
      if (a.type !== "add" && !one) return { error: "This person isn't on the team any more." };
      if (a.type === "add" && team.length >= MOST) return { error: `The team can have up to ${MOST} people.` };
      // The record names people, so two can't have one name.
      if (a.type === "add" && team.some((p) => p.name.toLowerCase() === a.name.toLowerCase())) return { error: `${a.name} is on the team already. Add a middle initial.` };
      if (a.type === "remove" && team.filter((p) => p.role === one!.role).length < 2) return { error: `${one!.name} is the only ${roleTitle[one!.role]}. Add another one first.` };
      const next = a.type === "add" ? [...team, { id: crypto.randomUUID().slice(0, 8), name: a.name, role: a.role }] : a.type === "remove" ? team.filter((p) => p !== one) : team.map((p) => (p === one ? { id: p.id, name: p.name, role: p.role, ...(a.away && { away: true }) } : p));
      await saveSettings(ws, { ...saved, team: next });
      return { team: next, left: a.type === "remove" || (a.type === "away" && a.away) ? one : undefined };
    });
    if ("error" in done) return fail(done.error, 400, a.type === "add" ? "name" : undefined);
    const moved = done.left ? await handOut(ws, async () => shareOut(ws, await loadAll(ws), done.left!, person, done.team)) : 0;
    return NextResponse.json({ team: done.team, moved });
  });
