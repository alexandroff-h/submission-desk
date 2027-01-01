# The sample submissions

Twelve made-up submissions. Each one tests something different.

| Submission | What to notice | Suggested |
|---|---|---|
| Kessler Machine Shop | Clean and complete, so no assistant sees it. The note says “no fireworks or explosives on site”, and the agent reads that as no reason to decline | Quote |
| Ridgeway Foods | The claims history is only promised. Send the sample reply to see it turn into a quote | Ask the broker |
| Tolland Furniture | The note says both buildings have sprinklers, and the schedule says one doesn't. The building value differs between the form and the schedule | Ask the broker |
| Lakefront Self Storage | There is a claims history, but it's older than 90 days | Ask the broker |
| Sparrowhawk Displays | The note says event supplies. The application says fireworks, a red flag, so it goes straight to an underwriter | Decline |
| Coral Bay Boat Works | The building is in Florida, which isn't on the list of states: the second red flag | Decline |
| Copper Finch Distilling | A distillery. No red flag matches and the industry isn't listed, so the agents are only 65% sure and ask a person to read it all | Decline |
| Orrin Cold Storage (two brokers) | The same business from two firms, with different values. The desk never tells one broker about the other, so these two go to an assistant | Ask the broker |
| Delmar Print Works | One year built is missing, and $18.4 million is above an underwriter's limit, so it goes to a senior once the broker answers | Ask the broker |
| Lanternhill Party Supply | The note mentions fireworks nights, and no file says whether they sell any. The desk asks one neutral question. Send the sample reply to see it turn into a quote | Ask the broker |
| Benning Hotels | Complete, and $62.2 million, so only the Chief Underwriting Officer can quote it | Refer |

The files are in `public/samples/`. Their claims histories are dated December 2026, so the 90-day rule starts to flag them in mid-March 2027. Change the dates in `scripts/make-samples.ts` and run `npm run samples` then.
