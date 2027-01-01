import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CaseScreen } from "@/app/components/case-screen";
import { Queue } from "@/app/components/queue";
import { viewOf } from "@/lib/case";
import { desk } from "@/lib/desk";
import { identity } from "@/lib/policy-system";
import { queueOf, unreadIn, waitingFor } from "@/lib/queue";

type Props = { params: Promise<{ id: string }> };
const load = async (p: Props["params"]) => { const [d, { id }] = await Promise.all([desk(), p]); return { ...d, self: d.all.find((h) => h.submission.id === id) }; };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { self } = await load(params);
  return { title: self ? identity(self).name || self.submission.subject : "Not found" };
}

export default async function CasePage({ params }: Props) {
  const { all, self, settings, team, person } = await load(params);
  if (!self) notFound();
  const id = self.submission.id;
  const groups = queueOf(all, person, settings, team);
  // With nothing of their own left, the next one is a file that nobody has read.
  const next = [...waitingFor(groups), ...unreadIn(groups)].find((r) => r.id !== id);
  // The screen keeps its own copy of the file, so it starts again when the broker writes from outside it.
  const heard = (self.state.letters ?? []).filter((l) => l.from === "broker").length + self.state.replies.length;
  return <CaseScreen key={`${id} ${person.id} ${heard}`} first={viewOf(self, all, person, settings, team)} name={identity(self).name || self.submission.subject} queue={<Queue groups={groups} current={id} />} next={next ? { id: next.id, name: next.name } : null} />;
}
