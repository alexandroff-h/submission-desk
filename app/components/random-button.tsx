"use client";
import { useRouter } from "next/navigation";

/** Dana: reviewers pick files at random. Decided files first. */
export function RandomButton({ ids }: { ids: string[] }) {
  const router = useRouter();
  return <button className="btn" onClick={() => router.push(`/case/${ids[Math.floor(Math.random() * ids.length)]}/record`)}>Pick one at random</button>;
}
