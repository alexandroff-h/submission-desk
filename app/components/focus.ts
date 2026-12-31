/** Moves the keyboard to the first of these that exists, once the screen has changed. Without it, focus is lost with the button that was pressed. */
export const focusOn = (...targets: string[]) =>
  void setTimeout(() => {
    const el = targets.map((t) => document.querySelector<HTMLElement>(t)).find(Boolean);
    if (!el) return;
    if (/^H\d$/.test(el.tagName)) el.tabIndex = -1;
    el.focus();
  }, 30);

/** Set when someone switches person from a file. The file screen is built again then, and picks the focus up. */
export const switched = { now: false };
