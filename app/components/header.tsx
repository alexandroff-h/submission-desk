"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { roleGroup, roles, type Member } from "@/config/client";
import { send } from "./send";
import { focusOn, switched } from "./focus";

const links = [["/", "Files"], ["/records", "Records"], ["/rules", "Rules"], ["/team", "Team"], ["/agents", "Agents"]] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {links.map(([href, label]) => (
        <Link key={href} href={href} data-key={href === "/" ? "f" : undefined} aria-keyshortcuts={href === "/" ? "f" : undefined} aria-current={path === href || (href === "/" && path.startsWith("/case")) ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}

/** Stand-in for signing in. The number says how many files wait for that person. */
export function PersonSwitch({ current, team }: { current: string; team: (Member & { waiting: number })[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const pick = (id: string) => (busy || id === current ? undefined : start(async () => { switched.now = location.pathname.startsWith("/case/"); await send("/api/person", { id }); router.refresh(); if (!switched.now) focusOn("#main h1"); }));
  return (
    <label className="as">
      <span>Working as</span>
      <select aria-label="Working as" value={current} aria-disabled={busy} data-key="w" aria-keyshortcuts="w" onChange={(e) => pick(e.target.value)}>
        {roles.map((r) => (
          <optgroup key={r} label={roleGroup[r]}>
            {team.filter((p) => p.role === r).map((p) => <option key={p.id} value={p.id}>{p.name}{p.away ? ", away" : ""}{p.waiting ? `, ${p.waiting} ${p.waiting === 1 ? "file" : "files"}` : ""}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
