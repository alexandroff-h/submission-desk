"use client";
import { useRouter } from "next/navigation";
import type { Member } from "@/config/client";
import { focusOn, switched } from "./focus";
import { send } from "./send";

export function SwitchTo({ person }: { person: Member }) {
  const router = useRouter();
  return <button className="btn" onClick={async () => { switched.now = location.pathname.startsWith("/case/"); await send("/api/person", { id: person.id }); router.refresh(); if (!switched.now) focusOn("#main h1"); }}>Work as {person.name}</button>;
}
