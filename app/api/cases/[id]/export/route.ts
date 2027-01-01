import { NextResponse } from "next/server";
import { loadCase, viewOf } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { currentPerson } from "@/lib/person";
import { toPolicySystem } from "@/lib/policy-system";
import { workspace } from "@/lib/workspace";

/** The file for a policy system that has no API: the same data as a spreadsheet, one row per location. */
export const GET = (_: Request, ctx: { params: Promise<{ id: string }> }) =>
  guarded(async () => {
    const { all, self, settings, team } = await loadCase(await workspace(), (await ctx.params).id);
    if (!self?.state.reader) return fail("This submission isn't read yet.", 404);
    const p = toPolicySystem(self, viewOf(self, all, await currentPerson(), settings, team).facts);
    const rows = p.locations.map((l) => ({ ...p.account, ...p.submission, ...l, ...p.coverages }));
    // A leading = + - or @ would run as a formula in a spreadsheet.
    const cell = (v: unknown) => `"${String(v ?? "").replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"`;
    const csv = rows.length ? [Object.keys(rows[0]).join(","), ...rows.map((r) => Object.values(r).map(cell).join(","))].join("\r\n") : "";
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="policy-system-${self.submission.id}.csv"` } });
  });
