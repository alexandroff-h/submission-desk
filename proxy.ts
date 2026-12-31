import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, validId } from "./lib/workspace-id";

/** Gives each new visitor a private workspace, kept in a cookie for 60 days. */
export function proxy(request: NextRequest) {
  const current = request.cookies.get(COOKIE)?.value;
  if (current && validId.test(current)) return NextResponse.next();
  const id = crypto.randomUUID();
  request.cookies.set(COOKIE, id);
  const response = NextResponse.next({ request: { headers: new Headers(request.headers) } });
  response.cookies.set(COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && request.nextUrl.protocol === "https:", maxAge: 60 * 60 * 24 * 60, path: "/" });
  return response;
}

export const config = { matcher: ["/((?!_next/|favicon|icon).*)"] };
