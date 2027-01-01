import type { Metadata } from "next";
import { agentMode } from "@/lib/agents";
import { getSettings } from "@/lib/store";
import { workspace } from "@/lib/workspace";
import { NewSubmission } from "../components/new-submission";

export const metadata: Metadata = { title: "Send a test email" };

export default async function NewPage() {
  const { settings } = await getSettings(await workspace());
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>Send a test email</h1><p>Send one as a broker would, and see what comes back. This stands in for the shared inbox.</p></div></div>
      <NewSubmission live={agentMode() === "live"} on={settings.firstReply} />
    </div>
  );
}
