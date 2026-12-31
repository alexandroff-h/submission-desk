import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { people } from "@/config/client";
import { fail } from "@/lib/http";
import { PERSON_COOKIE } from "@/lib/person";

export async function POST(request: Request) {
  const { id } = await request.json().catch(() => ({}));
  if (!people.some((p) => p.id === id)) return fail("Unknown person.");
  (await cookies()).set(PERSON_COOKIE, id, { httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 60, path: "/" });
  return NextResponse.json({ ok: true });
}
