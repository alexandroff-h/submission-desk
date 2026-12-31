import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CaseScreen } from "@/app/components/case-screen";
import { Queue } from "@/app/components/queue";
import { loadCase, viewOf } from "@/lib/case";
import { currentPerson } from "@/lib/person";
import { identity } from "@/lib/policy-system";
import { queueOf, waitingFor } from "@/lib/queue";
import { workspace } from "@/lib/workspace";

type Props = { params: Promise<{ id: string }> };
const load = async (p: Props["params"]) => loadCase(await workspace(), (await p).id);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { self } = await load(params);
  return { title: self ? identity(self).name || self.submission.subject : "Not found" };
}

export default async function CasePage({ params }: Props) {
  const [{ all, self, settings }, person] = await Promise.all([load(params), currentPerson()]);
  if (!self) notFound();
  const id = self.submission.id;
  const groups = queueOf(all, person, settings);
  const next = waitingFor(groups).find((r) => r.id !== id);
  return <CaseScreen key={id + person.id} first={viewOf(self, all, person, settings)} name={identity(self).name || self.submission.subject} queue={<Queue groups={groups} current={id} />} next={next ? { id: next.id, name: next.name } : null} />;
}
