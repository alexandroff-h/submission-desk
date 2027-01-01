"use client";
import { useRouter } from "next/navigation";
import { focusOn, switched } from "@/app/components/focus";
import { roleGroup, roles } from "@/config/client";
import type { DemoData, DemoFile } from "@/lib/demo";
import { Failed, usePost } from "./use-post";

/** Stands in for signing in. The number says how many files wait for that person. */
export function SignedInAs({ data, path, file, away }: { data: DemoData; path: string; file?: DemoFile; away: () => void }) {
  const router = useRouter();
  const { busy, failed, post } = usePost();
  const { person, team, chief } = data;
  const pick = async (id: string) => {
    if (busy || id === person) return;
    // Only the case screen picks the focus up by itself.
    switched.now = /^\/case\/[^/]+$/.test(path);
    const failure = await post("person", "/api/person", { id }, () => {
      router.refresh();
      away();
      if (!switched.now) focusOn("#main h1");
    });
    if (failure) switched.now = false;
  };
  const holder = file?.holder && file.holder.id !== person ? file.holder : null;
  const needsChief = ["/rules", "/team", "/agents"].includes(path) && person !== chief.id;
  return (
    <section>
      <h2><span id="demo-person">Signed in as</span> <kbd aria-hidden="true">W</kbd></h2>
      <select aria-labelledby="demo-person" value={person} aria-disabled={busy !== ""} data-key="w" aria-keyshortcuts="w" onChange={(e) => void pick(e.target.value)}>
        {roles.map((r) => (
          <optgroup key={r} label={roleGroup[r]}>
            {team.filter((p) => p.role === r).map((p) => <option key={p.id} value={p.id}>{p.name}{p.away ? ", away" : ""}{p.waiting ? `, ${p.waiting} ${p.waiting === 1 ? "file" : "files"}` : ""}</option>)}
          </optgroup>
        ))}
      </select>
      <p className="demo-soft">Stands in for a real sign-in.</p>
      {holder && <button className="demo-btn" aria-disabled={busy !== ""} onClick={() => void pick(holder.id)}>Switch to {holder.name}, who has this file</button>}
      {needsChief && <button className="demo-btn" aria-disabled={busy !== ""} onClick={() => void pick(chief.id)}>Switch to {chief.name}, who can change this</button>}
      <Failed at="person" failed={failed} />
    </section>
  );
}
