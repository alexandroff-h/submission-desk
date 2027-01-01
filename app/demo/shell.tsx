"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { focusOn } from "@/app/components/focus";
import type { DemoData } from "@/lib/demo";
import { Panel } from "./panel";

/** The width from which the panel sits next to the product. demo.css has the same number. */
const WIDE = "(min-width: 75rem)";
const remember = (closed: boolean) => void (document.cookie = `demo=${closed ? "closed" : "open"}; path=/; max-age=31536000; samesite=lax`);

/**
 * Puts the demo controls outside the product. On a wide screen they are docked
 * on the left. Closed, or on a smaller screen, a strip on top leads to them.
 * One dialog serves both, so nothing in the panel is lost when it moves.
 */
export function Demo({ data, children }: { data: DemoData; children: React.ReactNode }) {
  const path = usePathname();
  const [closed, setClosed] = useState(data.closed);
  const [drawer, setDrawer] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const away = useCallback(() => box.current?.close(), []);
  // What a broker sees has none of this.
  const outside = path.startsWith("/ask/");

  useEffect(away, [path, away]);
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    const dock = () => void (wide.matches && away());
    wide.addEventListener("change", dock);
    return () => wide.removeEventListener("change", dock);
  }, [away]);

  const show = () => {
    if (!window.matchMedia(WIDE).matches) {
      box.current?.showModal();
      return setDrawer(true);
    }
    setClosed(false);
    remember(false);
    focusOn(".demo-hide");
  };
  const hide = () => {
    if (drawer) return away();
    setClosed(true);
    remember(true);
    focusOn(".demo-strip button");
  };

  return (
    <div className={outside ? undefined : "demo-shell"} data-closed={closed || undefined}>
      {!outside && (
        <>
          <div className="demo demo-strip">
            <span>Demo controls</span>
            <button className="demo-btn" onClick={show}>Show</button>
          </div>
          <aside className="demo-dock" aria-label="Demo controls">
            <dialog
              className="demo demo-panel"
              ref={box}
              // Docked it is no dialog. Chrome ignores "none" on one, and a group without a name says nothing.
              role={drawer ? undefined : "group"}
              aria-label={drawer ? "Demo controls" : undefined}
              onClose={() => setDrawer(false)}
              onClick={(e) => e.target === e.currentTarget && away()}
            >
              <div className="demo-in"><Panel {...{ data, path, hide, away }} /></div>
            </dialog>
          </aside>
        </>
      )}
      <div className="app">{children}</div>
    </div>
  );
}
