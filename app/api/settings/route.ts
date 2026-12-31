import { NextResponse } from "next/server";
import { Settings, stateNames } from "@/config/guide";
import { routeNewFlags } from "@/lib/actions";
import { viewOf } from "@/lib/case";
import { describeChanges } from "@/lib/settings-text";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { identity } from "@/lib/policy-system";
import { getSettings, loadAll, saveSettings } from "@/lib/store";
import { versionOf } from "@/lib/version";
import { workspace } from "@/lib/workspace";

/** Saves the rules. Only the Chief Underwriting Officer may, and every change is kept with a name. */
export const POST = (request: Request) =>
  guarded(async () => {
    const [ws, person] = await Promise.all([workspace(), currentPerson()]);
    if (person.role !== "chief") return fail("Only the Chief Underwriting Officer can change the rules.", 403);
    const input = Settings.safeParse(await request.json().catch(() => null));
    if (!input.success) {
      const [issue] = input.error.issues;
      const about = { "A senior's limit has to be above an underwriter's.": "seniorAuthority", "The quick look has to start above the full read.": "quickAt" }[issue.message];
      return fail(issue.message, 400, about ?? (issue.path.length ? String(issue.path[0]) : undefined));
    }
    const unknown = input.data.states.find((s) => !(s in stateNames));
    if (unknown) return fail(`“${unknown}” isn't a US state. Use two letters, such as OH.`, 400, "states");
    const [{ settings: before, log }, all] = await Promise.all([getSettings(ws), loadAll(ws)]);
    const changes = describeChanges(before, input.data);
    if (!changes.length) return NextResponse.json({ changes, moved: [] });
    await saveSettings(ws, { settings: input.data, log: [{ at: new Date().toISOString(), who: person.name, version: versionOf(input.data), changes }, ...log].slice(0, 50) });
    // Open files that now read differently, so nobody is surprised later.
    const open = all.filter((h) => h.state.reader && h.state.stage !== "closed");
    const moved = open.flatMap((h) => {
      const [a, b] = [viewOf(h, all, person, before), viewOf(h, all, person, input.data)];
      const same = a.rules!.floor === b.rules!.floor && a.route!.person.id === b.route!.person.id && a.confidence?.level === b.confidence?.level;
      return same ? [] : [identity(h).name || h.submission.subject];
    });
    await routeNewFlags(ws, all, input.data);
    return NextResponse.json({ changes, moved: [...new Set(moved)] });
  });
