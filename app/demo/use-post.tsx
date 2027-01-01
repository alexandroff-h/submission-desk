"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { send } from "@/app/components/send";

type Failure = { at: string; text: string; field?: string };

/** One post at a time for a group of buttons. It stays busy until the page shows the change, so nothing goes twice. */
export function usePost() {
  const router = useRouter();
  const [doing, setDoing] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, start] = useTransition();
  const [failed, setFailed] = useState<Failure | null>(null);
  const running = useRef(false);
  const busy = sending || refreshing ? doing : "";
  /** `at` names the button, so the error shows next to it. `then` takes the place of the refresh. */
  async function post<T>(at: string, url: string, body: unknown, then?: (data: T) => void): Promise<Failure | undefined> {
    if (running.current || refreshing) return;
    running.current = true;
    setDoing(at);
    setSending(true);
    setFailed(null);
    const r = await send<T>(url, body);
    running.current = false;
    setSending(false);
    if (r.error !== undefined) {
      const failure = { at, text: r.error, field: r.field };
      setFailed(failure);
      return failure;
    }
    start(() => (then ? then(r.data) : router.refresh()));
  }
  return { busy, failed, post };
}

export const Failed = ({ at, failed }: { at: string; failed: Failure | null }) => (failed?.at === at && !failed.field ? <p className="demo-error" role="alert">{failed.text}</p> : null);
