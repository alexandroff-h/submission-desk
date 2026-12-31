import { NextResponse } from "next/server";
import { guarded } from "@/lib/http";
import { resetWorkspace } from "@/lib/store";
import { workspace } from "@/lib/workspace";

export const POST = () =>
  guarded(async () => {
    await resetWorkspace(await workspace());
    return NextResponse.json({ ok: true });
  });
