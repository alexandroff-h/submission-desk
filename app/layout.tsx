import "@fontsource-variable/hanken-grotesk/wght.css";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { client } from "@/config/client";
import { demoOf } from "@/lib/demo";
import { desk } from "@/lib/desk";
import { DevTools } from "./components/dev-tools";
import { Nav, SignedIn } from "./components/header";
import { Keys } from "./components/keys";
import { Demo } from "./demo/shell";
import "./tokens.css";
import "./app.css";
import "./demo/demo.css";

export const metadata: Metadata = { title: { default: `${client.product}, ${client.short}`, template: `%s, ${client.product}` }, robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };
export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const d = await desk();
  const closed = (await cookies()).get("demo")?.value === "closed";
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">Skip to the content</a>
        <Demo data={demoOf(d, closed)}>
          <header className="top">
            <Link className="brand" href="/">{client.short} desk</Link>
            <Nav />
            <Keys />
            <SignedIn name={d.person.name} title={d.person.title} />
          </header>
          <main id="main">{children}</main>
          <DevTools />
        </Demo>
      </body>
    </html>
  );
}
