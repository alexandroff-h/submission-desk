"use client";
import dynamic from "next/dynamic";

/** Agentation and DialKit, on the developer's machine only. NEXT_PUBLIC_DEVTOOLS=off hides them. */
const Panel = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEVTOOLS !== "off" ? dynamic(() => import("./dev-tools-panel"), { ssr: false }) : null;
export const DevTools = () => (Panel ? <Panel /> : null);
