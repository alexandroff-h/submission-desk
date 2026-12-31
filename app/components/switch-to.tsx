"use client";
import { useRouter } from "next/navigation";
import type { Person } from "@/config/client";
import { focusOn } from "./focus";
import { send } from "./send";

export function SwitchTo({ person }: { person: Person }) {
  const router = useRouter();
  return <button className="btn" onClick={async () => { await send("/api/person", { id: person.id }); router.refresh(); focusOn("#main h1", "#next h2"); }}>Work as {person.name}</button>;
}
