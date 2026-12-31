"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { people } from "@/config/client";
import { send } from "./send";

const links = [["/", "Files"], ["/records", "Records"], ["/rules", "Rules"], ["/agents", "Agents"]] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {links.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href || (href === "/" && path.startsWith("/case")) ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}

const short = { assistant: "assistant", underwriter: "underwriter", senior: "senior", chief: "chief" };

/** Stand-in for signing in. Four buttons on a wide screen, a list on a narrow one. */
export function PersonSwitch({ current }: { current: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const pick = (id: string) => busy || id === current ? undefined : start(async () => { await send("/api/person", { id }); router.refresh(); });
  return (
    <div className="as">
      <span id="as">Working as</span>
      <div className="who" role="group" aria-labelledby="as">
        {people.map((p) => <button key={p.id} aria-pressed={p.id === current} aria-disabled={busy} title={`${p.name}, ${p.title}`} onClick={() => pick(p.id)}>{p.name.split(" ")[0]}, {short[p.role]}</button>)}
      </div>
      <select className="who-list" aria-labelledby="as" value={current} aria-disabled={busy} onChange={(e) => pick(e.target.value)}>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name.split(" ")[0]}, {short[p.role]}</option>)}
      </select>
    </div>
  );
}
