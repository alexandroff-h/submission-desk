"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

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

/** Who is signed in. */
export function SignedIn({ name, title }: { name: string; title: string }) {
  return <p className="me"><b>{name}</b><span>{title}</span></p>;
}
