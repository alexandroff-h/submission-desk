"use client";

/**
 * A text field over a copy of its own words. The copy gives the field its height
 * and lights up the paragraph that belongs to the question under the pointer.
 */
export function Message({ id, label, value, onChange, lit: find }: { id: string; label: string; value: string; onChange: (v: string) => void; /** Gives the place of the paragraph to light up. */ lit?: (paragraphs: string[]) => number }) {
  const parts = value.split(/(\n\n+)/);
  // Every second part is the space between two paragraphs.
  const lit = find ? find(parts.filter((_, i) => i % 2 === 0)) * 2 : -1;
  return (
    <div className="msg">
      <div aria-hidden="true">{parts.map((p, i) => <span key={i} className={i === lit ? "on" : undefined}>{p}</span>)}{"\n"}</div>
      <textarea id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
