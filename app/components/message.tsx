"use client";

/**
 * A text field over a copy of its own words. The copy gives the field its height
 * and lights up the paragraph that belongs to the question under the pointer.
 */
export function Message({ id, label, value, onChange, hot = null, questions = 0 }: { id: string; label: string; value: string; onChange: (v: string) => void; hot?: number | null; questions?: number }) {
  const parts = value.split(/(\n\n+)/);
  const lit = hot === null ? -1 : questions > 1 ? parts.findIndex((p) => p.startsWith(`${hot + 1}.`)) : parts.findIndex((p) => p.includes("?"));
  return (
    <div className="msg">
      <div aria-hidden="true">{parts.map((p, i) => <span key={i} className={i === lit ? "on" : undefined}>{p}</span>)}{"\n"}</div>
      <textarea id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
