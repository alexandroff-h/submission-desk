/**
 * Every version of the agents that was tested, newest first. A test fails when
 * the model, the instructions or the guide change without a new line here.
 * approvedBy stays null here. ASSUMPTION: the Chief Underwriting Officer approves
 * each version, on the Agents page, and the record keeps the name and the time.
 */
export type Release = { version: string; date: string; what: string; approvedBy: string | null };
export const releases: Release[] = [
  { version: "4122bf95", date: "2027-01-01", what: "The triage agent can say that it can't tell what a red-flag word is about. The broker then gets a neutral question. Before, the agent had to call that a red flag.", approvedBy: null },
  { version: "197dd39c", date: "2027-01-01", what: "After the first live test: the reader takes every fact from a broker's reply, the triage agent knows that a reply settles a point, and the guide says what light manufacturing means.", approvedBy: null },
  { version: "c4aebba2", date: "2027-01-01", what: "The agents run on Claude Haiku 5.5, a smaller and much cheaper model. The instructions and the rules are the same. In the first live test, 12 of 14 samples came out as expected.", approvedBy: null },
  { version: "de959425", date: "2027-01-01", what: "The reader knows how filled-in forms look, ACORD forms among them, and a fourth instruction types out scans. A new rule answers each new email right away, with fixed sentences from plain code.", approvedBy: null },
  { version: "d290e253", date: "2026-12-31", what: "The triage agent reads each red-flag word in its context, so “no fireworks on site” is no longer a reason to decline. A person still checks those lines.", approvedBy: null },
  { version: "d8437136", date: "2026-12-31", what: "The checker numbers its questions in the order it lists them, and spells a place as the reader does. An address without a state is a question for the broker.", approvedBy: null },
  { version: "9e036b20", date: "2026-12-31", what: "A broker's reply counts as newer than the first documents. Two buildings in one town are told apart by their street.", approvedBy: null },
  { version: "dc9f6126", date: "2026-12-31", what: "The rules moved to a page the Chief Underwriting Officer can edit. Spreadsheets are read by plain code.", approvedBy: null },
  { version: "1fd7103c", date: "2026-12-31", what: "First version with Dana Whitfield's limits, the 90-day claims rule and the building value check.", approvedBy: null },
];
