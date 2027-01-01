import { docsOf } from "@/lib/agents";
import { loadCase } from "@/lib/case";
import { fail, guarded } from "@/lib/http";
import { getOriginal } from "@/lib/store";
import { workspace } from "@/lib/workspace";

/** What the bytes are, whatever the name says. Only these open in the browser. Anything else is a download. */
const kinds: [string, number[]][] = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
];
const typeOf = (data: Uint8Array) =>
  kinds.find(([, start]) => start.every((b, i) => data[i] === b))?.[0] ??
  // Some mail programs put a line break in front, and PDF readers allow that.
  (Buffer.from(data.subarray(0, 1024)).includes("%PDF-") ? "application/pdf" : undefined);

/** A file exactly as the broker sent it. */
export const GET = (_: Request, ctx: { params: Promise<{ id: string; doc: string }> }) =>
  guarded(async () => {
    const [ws, { id, doc }] = await Promise.all([workspace(), ctx.params]);
    const { self } = await loadCase(ws, id);
    const meta = self && docsOf(self).find((d) => d.id === doc && d.kept);
    const data = meta && (await getOriginal(ws, meta.kept!));
    if (!meta || !data) return fail("This file isn't here any more.", 404);
    const type = typeOf(data);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": type ?? "application/octet-stream",
        "Content-Disposition": `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`,
        // A stranger sent this file, so the browser may not guess what it is or run anything in it. A PDF opens in the browser's own viewer, which a sandbox would block.
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": type === "application/pdf" ? "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'" : "default-src 'none'; sandbox; frame-ancestors 'self'",
        "Cache-Control": "private, max-age=3600",
      },
    });
  });
