import type { Metadata } from "next";
import { TeamList } from "@/app/components/team-list";
import { roleGroup, roles } from "@/config/client";
import { desk } from "@/lib/desk";
import { money } from "@/lib/format";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const { person, team, settings, waiting } = await desk();
  const chief = team.find((p) => p.role === "chief")!;
  const may = { assistant: "Sort out what the desk can't settle with the broker", underwriter: `Quote up to ${money(settings.underwriterAuthority)}, or decline`, senior: `Quote up to ${money(settings.seniorAuthority)}, and files that a rule sends higher`, chief: "Everything above that, and every change to the rules, the agents and this list" };
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>Team</h1><p>A file goes to the first role that may decide it. In that role it goes to the person with the fewest open files.</p></div></div>
      <TeamList editable={person.role === "chief"} chief={chief} groups={roles.map((r) => ({ role: r, title: roleGroup[r], may: may[r], people: team.filter((p) => p.role === r).map((p) => ({ id: p.id, name: p.name, away: p.away, files: waiting(p.id) })) }))} />
    </div>
  );
}
