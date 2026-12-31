import type { Metadata } from "next";
import { agentMode } from "@/lib/agents";
import { NewSubmission } from "../components/new-submission";

export const metadata: Metadata = { title: "Add a submission" };

export default function NewPage() {
  return (
    <div className="page narrow">
      <div className="page-head"><div><h1>Add a submission</h1><p>Stands in for the shared inbox. PDFs with text, .xlsx, .csv and .txt files work. Scans don't yet.</p></div></div>
      {agentMode() === "recorded" && <p className="warn" style={{ marginBottom: "1rem" }}>You can add files and see how they're read. The agents need an API key before they can work on them.</p>}
      <NewSubmission />
    </div>
  );
}
