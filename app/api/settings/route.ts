import { NextResponse } from "next/server";
import { z } from "zod";
import { Settings, stateNames } from "@/config/guide";
import { routeNewFlags } from "@/lib/actions";
import { viewOf } from "@/lib/case";
import { describeChanges } from "@/lib/settings-text";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { identity } from "@/lib/policy-system";
import { changeSettings, getSettings, handOut, loadAll, saveSettings } from "@/lib/store";
import { versionOf } from "@/lib/version";
import { workspace } from "@/lib/workspace";

const Approve = z.object({ approve: z.array(z.string()).optional() });

/**
 * Changes the rules. Only the Chief Underwriting Officer may. The first call
 * saves nothing: it says what would change. The second carries that same list
 * back as the approval, and only then do the rules count.
 */
export const POST = (request: Request) =>
  guarded(async () => {
    const [ws, person] = await Promise.all([workspace(), currentPerson()]);
    if (person.role !== "chief") return fail("Only the Chief Underwriting Officer can change the rules.", 403);
    const body = await request.json().catch(() => null);
    const input = Settings.safeParse(body);
    if (!input.success) {
      const [issue] = input.error.issues;
      const about = { "A senior's limit has to be above an underwriter's.": "seniorAuthority", "The quick look has to start above the full read.": "quickAt" }[issue.message];
      return fail(issue.message, 400, about ?? (issue.path.length ? String(issue.path[0]) : undefined));
    }
    const unknown = input.data.states.find((s) => !(s in stateNames));
    if (unknown) return fail(`“${unknown}” isn't a US state. Use two letters, such as OH.`, 400, "states");
    const approved = Approve.safeParse(body).data?.approve;
    const [next, all, { team }] = [input.data, await loadAll(ws), await getSettings(ws)];
    const about = (v: ReturnType<typeof viewOf>) => JSON.stringify([v.flagged, v.rules!.hits.map((x) => x.id), v.open.map((i) => i.title)]);
    // Open files that would read differently, so nobody is surprised later.
    const effectOn = (before: Settings) => {
      const moved = all.filter((h) => h.state.reader && h.state.stage !== "closed").flatMap((h) => {
        const [a, b] = [viewOf(h, all, person, before, team), viewOf(h, all, person, next, team)];
        const same = a.rules!.floor === b.rules!.floor && a.route!.role === b.route!.role && a.confidence?.level === b.confidence?.level && about(a) === about(b);
        return same ? [] : [identity(h).name || h.submission.subject];
      });
      return { changes: describeChanges(before, next), moved: [...new Set(moved)] };
    };
    if (!approved) return NextResponse.json({ ...effectOn((await getSettings(ws)).settings), saved: false });
    const done = await changeSettings(ws, async ({ settings: before, log, ...rest }) => {
      const effect = effectOn(before);
      if (!effect.changes.length || JSON.stringify(approved) !== JSON.stringify(effect.changes)) return null;
      await saveSettings(ws, { ...rest, settings: next, log: [{ at: new Date().toISOString(), who: person.name, version: versionOf(next), changes: effect.changes }, ...log].slice(0, 50) });
      return effect;
    });
    if (!done) return fail("The rules changed since you looked. Review the change again.", 409);
    // Waiting for a turn takes a moment, so this asks again who is here.
    await handOut(ws, async () => { const [now, latest] = await Promise.all([loadAll(ws), getSettings(ws)]); await routeNewFlags(ws, now, latest.settings, latest.team); });
    return NextResponse.json({ ...done, saved: true });
  });
