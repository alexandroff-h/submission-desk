import Link from "next/link";
import { DISPUTE } from "@/lib/receipt";

/** A message to the broker. Its way out is a link, as it would be in a real mail. */
export function Letter({ body, id }: { body: string; id: string }) {
  const [before, after] = body.split(DISPUTE);
  const link = DISPUTE.slice(DISPUTE.indexOf("Ask"));
  return <p className="sent">{before}{after !== undefined && <>{DISPUTE.slice(0, -link.length)}<Link href={`/ask/${id}`}>{link}</Link>{after}</>}</p>;
}
