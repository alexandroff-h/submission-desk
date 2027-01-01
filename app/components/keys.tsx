"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { focusOn } from "./focus";

/** What the keys do, in the words of the help window. */
const groups: [string, [string[], string][]][] = [
  ["In the list", [[["J", "K"], "Next or previous file. The arrow keys work too"], [["Enter"], "Open the file"]]],
  ["In a file", [[["J", "K"], "Next or previous file"], [["1", "2", "3", "4"], "What matters, documents, all facts, emails"], [["E"], "Go to the next proof. Enter opens it, Esc comes back"], [["O"], "Show the original file, or its text"], [["A"], "Answer the first open question"]]],
  ["The next step", [[["N"], "Go to the main button. Enter presses it"], [["Q", "D", "R"], "Quote, decline or refer"], [["B"], "Send it back to an assistant"], [["T"], "Take a file over from a colleague"]]],
  ["While you type", [[["Ctrl", "Enter"], "Save or send. On a Mac, Command and Enter"], [["Esc"], "Leave the field"]]],
  ["Anywhere", [[["F"], "All files"], [["?"], "Show this list"]]],
];

const visible = (el: HTMLElement) => el.checkVisibility() && !el.closest("details:not([open]) > :not(summary)");
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => visible(el) && !(el as HTMLButtonElement).disabled);
const typing = "input:not([type=radio], [type=checkbox], [type=file]), textarea, select, [contenteditable=true]";

/** Goes one on from where the keyboard is. Before the first one, it starts at the first. */
function step(list: HTMLElement[], by: number) {
  if (!list.length) return false;
  const at = list.indexOf(document.activeElement as HTMLElement);
  const to = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + by))];
  to.focus({ preventScroll: true });
  to.scrollIntoView({ block: "nearest" });
  return true;
}

/**
 * Keys for the whole desk. A control names its key in data-key, and the key
 * presses it. A key never decides, sends or confirms anything by itself: on
 * those controls (data-press="focus") it only moves there, and Enter presses.
 */
export function Keys() {
  const path = usePathname();
  const box = useRef<HTMLDialogElement>(null);
  const [on, setOn] = useState(true);
  const moved = useRef(false);

  useEffect(() => setOn(localStorage.getItem("keys") !== "off"), []);
  useEffect(() => void (document.body.dataset.keys = on ? "on" : "off"), [on]);
  // After another file has opened, the keyboard starts at its top, and not at the top of the page because the pressed link is gone.
  const last = useRef(path);
  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    const lost = path.startsWith("/case/") && (!document.activeElement || document.activeElement === document.body);
    if (moved.current) focusOn("#main h1");
    // Going back in the browser lands here too, and then the page keeps its place.
    else if (lost) setTimeout(() => { const h = document.querySelector<HTMLElement>("#main h1"); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } }, 30);
    moved.current = false;
  }, [path]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : document.body;
      if (e.defaultPrevented || e.isComposing || box.current?.open) return;
      const field = el.closest<HTMLElement>(typing);
      if (field) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          const form = field.closest("form");
          if (form) form.requestSubmit();
          else field.closest("#next")?.querySelector<HTMLElement>(".bar .btn.main")?.click();
        } else if (e.key === "Escape") field.blur();
        // A closed list jumps to a name that starts with the letter, and that would switch the person at once.
        else if (field.dataset.key === "w" && e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || !on) return;
      // On a keyboard with other letters, the place of the key counts.
      const k = e.key.length === 1 && e.key.charCodeAt(0) > 127 ? e.code.replace(/^Key|^Digit/, "").toLowerCase() : e.key.toLowerCase();
      const done = () => e.preventDefault();
      // With a dialog over the page, such as a drawer, only the keys of its own controls work.
      const over = document.querySelector("dialog:modal");
      if (over && !over.querySelector(`[data-key="${CSS.escape(k)}"]`)) return;

      if (k === "?" || (e.shiftKey && e.code === "Slash")) {
        // The broker's page has no header, so the window would be open and invisible.
        if (box.current?.parentElement?.checkVisibility()) { done(); box.current.showModal(); }
        return;
      }
      if (k === "j" || k === "k" || k === "arrowdown" || k === "arrowup") {
        const by = k === "j" || k === "arrowdown" ? 1 : -1;
        const inFile = document.querySelector(".desk");
        if (!inFile) return void (step(all(".entry a[href]"), by) && done());
        // In a file the arrow keys scroll, and the list can be hidden on a narrow screen.
        if (k.startsWith("arrow")) return;
        const files = [...document.querySelectorAll<HTMLElement>(".queue a[href]")].filter((a) => !a.closest("details:not([open])"));
        const at = files.findIndex((a) => a.getAttribute("aria-current") === "page");
        const to = files[at < 0 ? 0 : at + by];
        if (!to || e.repeat) return;
        done();
        moved.current = true;
        return to.click();
      }
      if (e.repeat) return;
      if (k === "e") return void (step(all(".file .source"), e.shiftKey ? -1 : 1) && done());
      if (k === "n") {
        const to = ["#next .bar .btn.main", "#next .opts input:checked", "#next .opts input", "#next .btn", ".page .btn.main"].flatMap((s) => all(s))[0];
        if (to) { done(); to.focus(); }
        return;
      }
      const to = all(`[data-key="${CSS.escape(k)}"]`)[0];
      if (!to) return;
      done();
      to.focus();
      // Opens the list, so the arrow keys move in it and Enter picks. Not every browser can.
      if (to instanceof HTMLSelectElement) { try { to.showPicker(); } catch {} }
      else if (to.dataset.press !== "focus") to.click();
      if (to.dataset.then) focusOn(to.dataset.then);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [on]);

  return (
    <>
      <button className="keys-open" aria-keyshortcuts={on ? "?" : undefined} aria-haspopup="dialog" onClick={() => box.current?.showModal()}>Keys <kbd aria-hidden="true">?</kbd></button>
      <dialog className="keys" ref={box} aria-labelledby="keys-title" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div>
          <div className="keys-head"><h2 id="keys-title">Keyboard</h2><button className="btn" autoFocus onClick={() => box.current?.close()}>Close</button></div>
          <p className="soft">A key never saves a decision or sends anything by itself. Enter does.</p>
          <div className="keys-groups">
            {groups.map(([title, rows]) => (
              <section key={title}>
                <h3>{title}</h3>
                <dl>{rows.map(([keys, what]) => <div key={what}><dt>{keys.map((x) => <kbd key={x}>{x}</kbd>)}</dt><dd>{what}</dd></div>)}</dl>
              </section>
            ))}
          </div>
          <label className="keys-on"><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); localStorage.setItem("keys", e.target.checked ? "on" : "off"); }} />Use single keys</label>
        </div>
      </dialog>
    </>
  );
}
