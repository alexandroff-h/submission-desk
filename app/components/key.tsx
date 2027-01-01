/** The key for a control, on the control. It shows Enter instead once the keyboard is on it, because then Enter presses it. Screen readers get aria-keyshortcuts. */
export const Key = ({ k }: { k: string }) => <kbd aria-hidden="true"><span>{k.toUpperCase()}</span><span>Enter</span></kbd>;
