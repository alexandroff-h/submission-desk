import Link from "next/link";
import type { Group } from "@/lib/queue";

/** The files beside the open one, so the next is one press away. Other people's files stay folded. */
export function Queue({ groups, current }: { groups: Group[]; current: string }) {
  const mine = groups.filter((g) => g.mine);
  const rest = groups.filter((g) => !g.mine);
  const count = rest.reduce((n, g) => n + g.rows.length, 0);
  const list = (g: Group) => (
    <section key={g.key}>
      <h2>{g.title} <span>{g.rows.length}</span></h2>
      <ul>{g.rows.map((r) => <li key={r.id}><Link href={`/case/${r.id}`} aria-current={r.id === current ? "page" : undefined}><b>{r.name}</b><small>{g.key === "pass" && r.value ? `${r.value}. ` : ""}{r.why}</small></Link></li>)}</ul>
    </section>
  );
  return (
    <>
      {mine.length ? mine.map(list) : <p className="none">Nothing waits for you.</p>}
      {count > 0 && <details open={rest.some((g) => g.rows.some((r) => r.id === current)) || !mine.length}><summary>Everyone&apos;s files <span>{count}</span></summary>{rest.map(list)}</details>}
    </>
  );
}
