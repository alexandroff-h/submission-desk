import "@fontsource-variable/hanken-grotesk/wght.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { client } from "@/config/client";
import { agentMode } from "@/lib/agents";
import { desk } from "@/lib/desk";
import { recordsAreTemporary } from "@/lib/store";
import { DevTools } from "./components/dev-tools";
import { Nav, PersonSwitch } from "./components/header";
import { Keys } from "./components/keys";
import "./tokens.css";
import "./app.css";

export const metadata: Metadata = { title: { default: `${client.product}, ${client.short}`, template: `%s, ${client.product}` }, robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };
export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const { person, team, waiting } = await desk();
  const demo = [agentMode() === "recorded" && "Demo with saved agent answers", recordsAreTemporary && "Records may disappear, because no store is connected"].filter(Boolean).join(". ");
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">Skip to the content</a>
        <header className="top">
          <Link className="brand" href="/">{client.short} desk</Link>
          <Nav />
          {demo && <p className="demo">{demo}</p>}
          <Keys />
          <PersonSwitch current={person.id} team={team.map((p) => ({ id: p.id, name: p.name, role: p.role, away: p.away, waiting: waiting(p.id) }))} />
        </header>
        <main id="main">{children}</main>
        <DevTools />
      </body>
    </html>
  );
}
