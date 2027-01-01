"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { roleTitle, roles, type Person, type Role } from "@/config/client";
import { focusOn } from "./focus";
import { send } from "./send";
import { SwitchTo } from "./switch-to";

type Group = { role: Role; title: string; may: string; people: { id: string; name: string; away?: boolean; files: number }[] };

/** Who works here. Only the chief changes it, and every open file of someone who leaves goes to a colleague. */
export function TeamList({ groups, editable, chief }: { groups: Group[]; editable: boolean; chief: Person }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ error?: string; text?: string; at?: string }>({});
  const change = async (body: object, done: (moved: number) => string) => {
    if (busy) return false;
    setBusy(true);
    const r = await send<{ moved: number }>("/api/team", body);
    setBusy(false);
    setSaid(r.error !== undefined ? { error: r.error, at: r.field } : { text: done(r.data.moved) });
    if (r.error === undefined) router.refresh();
    return r.error === undefined;
  };
  const moved = (n: number) => (n ? ` ${n} open ${n === 1 ? "file" : "files"} went to colleagues.` : "");
  return (
    <>
      {groups.map((g) => (
        <section className="block" key={g.role}>
          <h2>{g.title}</h2>
          <p className="soft">{g.may}.</p>
          <ul className="people">
            {g.people.map((p) => (
              <li key={p.id}>
                <b>{p.name}</b>
                <span className="soft">{p.away ? "Away, gets no new files" : ""}{p.away && p.files ? ". " : ""}{p.files ? `${p.files} open ${p.files === 1 ? "file" : "files"}` : p.away ? "" : "Free"}</span>
                {editable && (
                  <span className="edit">
                    <button className="link" aria-disabled={busy} onClick={() => change({ type: "away", id: p.id, away: !p.away }, (n) => `${p.name} is ${p.away ? "back" : "away"}.${moved(n)}`)}>{p.away ? "Mark as back" : "Mark as away"}<span className="sr">, {p.name}</span></button>
                    {g.people.length > 1 && <button className="link" aria-disabled={busy} onClick={async () => { if (await change({ type: "remove", id: p.id }, (n) => `${p.name} is off the list.${moved(n)}`)) focusOn("#said"); }}>Remove<span className="sr"> {p.name}</span></button>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p id="said" role="status" tabIndex={-1} className="said">{said.text}</p>
      {said.error && !said.at && <p className="error" role="alert">{said.error}</p>}
      {editable ? (
        <form
          className="block"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            if (await change({ type: "add", name: f.get("name"), role: f.get("role") }, () => `${f.get("name")} is on the team.`)) form.reset();
            focusOn("#name");
          }}
        >
          <h2>Add a person</h2>
          <div className="two">
            <div className="f"><label htmlFor="name">Name</label><input id="name" name="name" autoComplete="off" maxLength={60} aria-invalid={said.at === "name"} aria-describedby={said.at === "name" ? "name-error" : undefined} /></div>
            <div className="f"><label htmlFor="role">Role</label><select id="role" name="role" defaultValue="underwriter">{roles.map((r) => <option key={r} value={r}>{roleTitle[r].replace(/^./, (c) => c.toUpperCase())}</option>)}</select></div>
          </div>
          {said.at === "name" && <p className="error" id="name-error" role="alert">{said.error}</p>}
          <button className="btn main" aria-disabled={busy}>Add to the team</button>
        </form>
      ) : <div className="save-note"><p className="soft">Only {chief.name} can change the team.</p><SwitchTo person={chief} /></div>}
    </>
  );
}
