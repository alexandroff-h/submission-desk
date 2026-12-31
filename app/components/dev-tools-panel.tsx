"use client";
import { Agentation } from "agentation";
import { DialRoot, useDialKit } from "dialkit";
import "dialkit/styles.css";
import { useEffect } from "react";

/** The motion values that have to feel right. Once one is settled, its number goes into tokens.css and its dial goes away. */
export default function DevToolsPanel() {
  const p = useDialKit("Motion", {
    pressScale: [0.98, 0.94, 1, 0.005],
    pressMs: [140, 60, 260, 10],
    highlightMs: [160, 0, 500, 10],
    enterMs: [220, 0, 450, 10],
    enterRise: [6, 0, 16, 1],
  });
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--press-scale", String(p.pressScale));
    root.setProperty("--press", `${p.pressMs}ms`);
    root.setProperty("--quick", `${p.highlightMs}ms`);
    root.setProperty("--enter", `${p.enterMs}ms`);
    root.setProperty("--rise", `${p.enterRise}px`);
  }, [p.pressScale, p.pressMs, p.highlightMs, p.enterMs, p.enterRise]);
  return (
    <>
      <DialRoot position="bottom-left" defaultOpen={false} />
      <Agentation />
    </>
  );
}
