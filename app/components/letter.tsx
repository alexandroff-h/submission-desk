import Link from "next/link";
import { Fragment } from "react";
import { DISPUTE } from "@/lib/receipt";

/** A message to the broker. Its way out is a link, as it would be in a real mail. Two automatic mails can show as one, so there can be two of them. */
export function Letter({ body, id }: { body: string; id: string }) {
  const link = DISPUTE.slice(DISPUTE.indexOf("Ask"));
  return <p className="sent">{body.split(DISPUTE).map((part, i) => <Fragment key={i}>{i > 0 && <>{DISPUTE.slice(0, -link.length)}<Link href={`/ask/${id}`}>{link}</Link></>}{part}</Fragment>)}</p>;
}
