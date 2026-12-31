import { cookies } from "next/headers";
import { COOKIE, validId } from "./workspace-id";

/** This visitor's workspace. proxy.ts sets the cookie before any page loads. */
export async function workspace() {
  const id = (await cookies()).get(COOKIE)?.value;
  if (!id || !validId.test(id)) throw new Error("No workspace. Reload the page.");
  return id;
}
