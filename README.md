# Submission desk

Brokers' submissions are read, checked and compared with Tarnfield's own rules before anyone opens them. The broker hears within about a minute if something is missing. A clean file goes straight to an underwriter who may quote it, with the quote drafted except for the price. So does a red flag, ready to decline. An assistant only sees what the desk can't settle with the broker. Every submission keeps a record of what was used, what was suggested, who decided and why.

**Live link:** https://submission-desk-eta.vercel.app

The dark panel on the left is the demo, not the product. It holds what a real desk would get from elsewhere: the sign-in, the brokers' replies and new emails from a shared inbox, and reading the unread files, which here waits for a button to save AI credit. It also holds starting over. **Hide** closes it, and the product works the same without it.

## The path

1. **A submission arrives** the way brokers send it today: an email with their own PDFs and a spreadsheet. Nobody fills in a form for Tarnfield. Code reads forms box by box, so an answer stays with its own label and an empty box counts as empty. ACORD forms, the US standard, also work once they are printed to a PDF and have no boxes left. Scans and photos are typed out by the model first, and a person is told to check them. A file nobody can open, or a page nobody could read, becomes a question to the broker.
2. **Plain code reads the spreadsheet** (.xlsx or .csv) when it knows the columns: no AI, no cost, the same answer every time.
3. **Reader agent.** Reads the mail, the PDFs and any spreadsheet the code doesn't recognise. Each fact carries the exact words it came from, and the code checks that those words are really in the document, and that a number or a date is in them.
4. **Checker agent.** Finds what is missing, what disagrees, and whether another broker sent the same business, using a search of the submissions already held. It drafts one message to the broker.
5. **Triage agent.** Reads the rules with a tool and suggests quote, refer, ask or decline, with the guideline behind each reason. Plain code finds every line with a red-flag word, and the agent says whether the word is really about this business. “No fireworks on site” is no reason to decline. Neither is the question about explosives that every ACORD application prints, unless it's answered with a yes.
6. **Rule check.** The same rules in plain code. If an agent goes softer than the rules allow, the screen says so. The one thing it takes from the agent is that reading of a red-flag word, and only when the agent read every line that has it. Otherwise the word counts, and nobody can confirm that decline in one press. A person sees each word the agent set aside, with its line.
7. **The reason and how sure.** Every prepared file shows both, in the list, on the file and in the record. The number is worked out from checks: does the rule check agree, was every quote found, did only the agent judge something. Each reason shows the points it takes off, and a link that opens the exact line behind it. The screen also says what to do with the number (“A quick look is enough”). It never decides.
8. **Questions go to the broker by themselves.** Something missing, two values that disagree, a file nobody could read, or a red-flag word that could mean either thing: the desk asks once, in one message, and the file waits for the answer. Every message has a way out, “Already in your files? Ask a person to check.” That brings the file to an assistant.
9. **Each file finds its person.** It goes to the first role that may decide it, and in that role to whoever has the fewest open files. Two files about the same business go to one assistant. The chief keeps the list on the **Team** page: add someone, remove them, or mark them as away. A colleague in the same role can take a file over.
10. **Red flags** skip the assistant too. When the agents agree, an underwriter confirms them, one by one or all at once. Otherwise the underwriter opens the file and decides. The rule fills in the reason, and the record says so. The broker hears nothing about it before that. After a decline the broker can ask for a second look, which goes to someone more senior.
11. **The assistant** gets what is left: two brokers with the same business, a question the desk can't put into words, or a broker who says the answer is already there. Each open question stands beside the words that caused it, with a message already written. They approve it, type the answer if they know it, close a vague point with a reason, or pass the file on.
12. **The underwriter** sees the few facts that decide it. The whole submission is one tab away, and every fact opens it at the right words. **Show the original** puts the broker's own file there, at the same page, in case the text was read wrong. That works for PDFs and photos. A spreadsheet is a download. A quote is drafted except for the price, which is always theirs. A quote also goes to the broker as a message, drafted from the typed price, and the underwriter can change it before saving. They can also decline, refer or send back, and always write why. Nobody can quote above their own limit, or while a question is still open.
13. **The emails** have a tab of their own on each file: what the broker sent, every automatic reply, every message a person approved, and each answer. When the broker answers, the newest answer also stands beside the next step, and the first view lists the values it gave.
14. **The record** keeps every step, and shows if an entry was changed later.

**The automatic messages.** The first one goes out as soon as the documents are read, while the broker is still at their desk. It says what came in and asks for what is missing or doesn't match. If reading takes longer than 45 seconds, a short “we have it” goes first and the questions follow. No agent writes them: the sentences are fixed and plain code fills them in. They never give a decision, and never mention another broker or a red flag. A red-flag word holds the questions back until the agents have read it in its context. If it's clearly about the business, the broker hears nothing and an underwriter decides. If it clearly isn't, the questions go out. If the documents don't say, the message asks one neutral question: “Your files mention fireworks. Does the business make, sell, store or use any?” A quote that the code can't find in the document isn't asked about: a person looks first. Each later reply from the broker gets an answer the same way, and nothing is asked twice. Try it with **Bakery, with things missing** in the demo panel, and then **Send Paul's answer** in the panel's section for that file. Grant can turn it off on the **Rules** page, and then an assistant approves each message.

**Without a mouse.** Press `?` anywhere for the list. J and K move through the files, 1 to 4 switch between what matters, the documents, the facts and the emails, E walks through the proofs and Enter opens one, Esc comes back, N goes to the main button. Underwriters have Q, D, R and B for quote, decline, refer and send back, and Ctrl or Command with Enter saves. A letter alone never saves or sends anything. Single keys can be turned off in the same list.

The agents start with **Read all** in the demo panel, or when someone opens a file. With a real inbox they'd start when an email arrives. Switch between the people with **Signed in as** in the demo panel. Grant Ellery, the Chief Underwriting Officer, can change the red flags, the limits and the routing on the **Rules** page. The page first shows what would change and which open files it moves. Nothing counts until Grant approves it, and the approval is kept with a name and a time. The agents need a yes of their own, on the **Agents** page. It shows which version is in use, whether it was tested, and who approved the agents and the last rule change.

## What is real and what is made up

| Part | Status |
|---|---|
| The three agents | Real calls to Claude Haiku 5.5, once `ANTHROPIC_API_KEY` is set. All three together take 20 to 30 seconds and cost about half a cent for each submission |
| Agent tools (search, rules) | Real tool calls, answered by this app |
| Reading PDFs, forms and spreadsheets | Real code. Tested on our own samples and on blank ACORD 125, 126 and 140 forms that we filled in with made-up answers, both fillable and printed to a PDF. Those forms are copyrighted, so they aren't in this repository |
| Reading scans and photos | A real call to the model, so it needs the key. Tried live on one typed form, scanned at a slight angle: all seven facts came out right. Handwriting and poor photos are untested. The upload doesn't wait for it. Up to 10 scans a day for each visitor |
| Spreadsheet reading, rule check, routing, how sure, limits, record | Real code |
| Shared inbox | Made up: samples, plus **Write your own** under **Send an email as a broker** in the demo panel for your own files. The panel stands in for the mailbox, and the agents start when a file opens |
| Policy system | A stand-in: `lib/policy-system.ts` follows the steps in Guidewire's public documentation (submission, quote, decline) and refuses a quote when a building detail is missing. The spreadsheet download is real |
| Authority limits, claims history rule | From Dana Whitfield |
| The rest of the rules, and the people | Invented until the client shares theirs: the **Rules** page and `config/` |
| Automatic messages | Really written and timed by the app, but shown on screen and never sent. The broker's page behind “Ask a person to check” works |
| Original files | Really stored, with the submission, for as long as the workspace lasts |
| Other messages to the broker | Drafted, approved by a person and saved, never sent |
| Sign-in | Made up: anyone can switch person, under **Signed in as** in the demo panel |

Without a key, the samples replay saved answers, and **How this was checked** on each file says so. A value that someone types still goes through the rule check, but the saved answers don't change with it. Those answers come from a live run on 1 January 2027. `npm run agents -- --save` saves new ones.

## What Dana told us

Dana Whitfield, Head of Underwriting Operations, answered five questions on 31 December 2026. Each answer shaped the build.

| Dana's answer | What it became |
|---|---|
| Underwriters quote up to $10 million, seniors up to $50 million, and above that it's the Chief Underwriting Officer | Four roles with those limits, enforced on the server. A file goes straight to the first role that may decide it |
| Any exception to the guide is referred, whatever its size | An underwriter can decline a file outside the appetite, or refer it, but not quote it |
| About three in ten are outside the appetite, usually found after keying | Red flags are found before anyone opens the file, and an underwriter confirms them in one press |
| About 45 minutes of an assistant's time each, and four in ten arrive with something missing | The desk reads the files and asks the broker itself. A clean file never reaches an assistant |
| Claims history has to cover five years and be issued in the last 90 days | A rule with a date check |
| The building value on the form often differs from the schedule | Compared on every file, and the broker is asked which is right |
| Reviewers pick files at random and ask what we had and why we decided | One record per file with a short summary on top, and a button that picks one at random |
| Compliance asks how agents are tested, who approves changes and how decisions are explained | The **Agents** page: who approved the agents and each rule change, and the latest test. Every record of a live run names the version it used |

## Assumptions

Dana had no answer to some of these and asked what we'd assume. Each is a guess until the client confirms it.

1. **Declines.** The brief says a person decides, and Dana has no list of automatic declines. So a red flag prepares everything, and an underwriter still confirms it. The agent can misread a word in context, so a word it sets aside lowers how sure the suggestion is, and a person checks the line. We don't warn the broker before a person has decided.
2. **How sure.** The 90% and 70% lines and the weights behind the number are our guess. Tune them on submissions Tarnfield has already decided. We don't ask the model how sure it is, because it can be sure and wrong.
3. **The rules' contents.** Which industries, states and building types are accepted, and the limits on age, sprinklers, claims, revenue and liability, are ours. Dana gave us four things: both authority limits, the 90-day claims history, asking for missing building details, and asking when two documents disagree.
4. **Where the three days go.** Dana has no breakdown. We assume most of it is waiting: in the inbox, and for brokers' answers.
5. **Approving a change.** A person approves every change, and we assume it's the Chief Underwriting Officer. A rule change counts only after that. A change to the agents' instructions or the model needs the same approval on the **Agents** page. It starts with agents nobody has approved yet, and the **Agents** page shows that. A real desk shouldn't run them, or approve them before a test, and this version doesn't block either.
6. **Grounds for refusal.** We assume compliance would refuse a product where an agent decides, where a value has no source, or where a change goes in without a person's approval. None of those can happen without it showing.
7. All questions to a broker go in one message, because a second round costs days. The automatic message asks what plain code is sure of. If a person still has something to ask, their message leaves out what the broker was already asked.
8. An open question comes before a referral, and nobody can quote until it's settled: by the broker's reply, by a person who types the answer, or, when no rule needs the answer, by a person who gives a reason. The record keeps who did. A broker's reply counts as newer than the first documents, but it never overrides what a person typed before it: the two are shown side by side.
9. When two brokers send the same business, the desk asks for a letter naming the broker, and never tells one about the other. When the letter comes, a person marks which broker the insured named.
10. The rule check can judge states, building types, red-flag words, dates and numbers. Whether an industry fits is judged by the triage agent and the people.
11. Documents can contain instructions aimed at an AI. The agents are told not to follow them, and the rule check ignores the agents' suggestion. It does rely on the facts the reader found, and on the reading of a red-flag word, which is why a person sees each word that was set aside.
12. The record shows an edit, or a removal from the middle. It can't show that the newest entry was removed, and it doesn't stop someone who controls the whole store. A rollout needs write-once storage.
13. Brokers send their own files, and other insurers get the same ones, so we read what they send and don't ask for a Tarnfield form. Application forms are often a standard one. Claims histories differ from insurer to insurer. Plain code reads spreadsheets with known columns, and the reader agent reads the rest. Dana's team gets submissions by email, so email is the way in here. Across the US market, insurers also take them through their own portals ([Ivans, 2024](https://www.ivans.com/globalassets/all-documents/resources/reports/2024-agency-carrier-connectivity-trends.pdf)). The same check could sit behind an upload page.
14. Each visitor to the live link gets a private workspace for 60 days. There is no sign-in, so it isn't ready for real submissions.
15. Automatic messages leave without a person's approval. They say that the files are in, ask for something missing, ask which of two values is right, or ask what a word means. We assume that's fine because the sentences are fixed, they rest on Tarnfield's own rules, and they say that a person decides. If compliance disagrees, one switch on the **Rules** page turns them off, and a person approves every message again.
16. Sharing work by the number of open files is the simplest fair rule. It doesn't know who specialises in what, or how big a file is. Tarnfield may want that later.

## Run it

```bash
npm install
cp .env.example .env.local   # then put your key in .env.local
npm run dev
```

The key comes from the Claude Console. It stays on the server and never reaches the browser.

```bash
npm test                     # 143 tests, no key needed
npm run agents               # runs the agents on every sample and updates the Agents page
npm run agents -- --save     # also saves the answers for the recorded mode
npm run samples              # makes the sample files again
```

## Put it online

1. Push this folder to a GitHub repository.
2. Import the repository in Vercel. From then on, every push to `main` goes live.
3. Put the key in `.env.local`, run `npm run agents -- --save` and `npm test`, look at any line marked CHECK, and commit `fixtures/`. The Agents page then shows a test with live answers.
4. Add `ANTHROPIC_API_KEY` under the project's environment variables.
5. Add Upstash Redis from the project's Storage tab. It fills in its two settings itself. The site needs it: Vercel answers from several servers that share no disk, so without a store a file can lose its work between two clicks.
6. Deploy, then open the link in a private window and open one sample. Under **How this was checked**, each agent should name its model. “Saved answer” means that the key is missing.

`MAX_STEPS_PER_DAY` caps agent runs for the whole site (150 steps is 50 submissions), because anyone with the link can use the key's budget. When this limit, the credit or the account's spend limit is used up, the samples use saved answers, marked as saved, so the link keeps working. Set a spend limit in the Claude Console too.

## Change the agents

After a change to the model, the instructions or the starting rules, run `npm run agents` and add the new version to `config/releases.ts`. A test fails until you do.

## Change the look

`app/tokens.css` holds every colour, size, typeface and speed. `app/app.css` holds the layout. Yellow has one job: it marks the exact words or cell a value came from. Green is for what a person can press.

In development, two tools sit in the corner: Agentation (click a part of the page and leave a note for an agent) and DialKit (sliders for the motion). Neither is in the production build. `NEXT_PUBLIC_DEVTOOLS=off npm run dev` hides them.

## Where things are

```
config/      the client, the people, the starting rules, the tested versions
samples/     the sample submissions (their files are in public/samples/)
lib/agents/  prompts, tools and the model call
lib/         reading files, rule check, routing, how sure, actions, record, policy system stand-in, demo data for the panel
app/         screens and server routes
app/demo/    the demo panel, kept apart from the product (the product never imports it)
test/        tests
```

## Left out, and next

- Word documents and old .xls files
- Very long mail: one file can hold 90,000 characters, and one email with its files 180,000. A filled ACORD 125, 126 and 140 together have about 44,000
- The real shared inbox, sending the message, and matching the reply to its file
- The real policy system. Today the data goes out as a spreadsheet, and the stand-in shows the steps a connection would take
- A public page where a broker can drop the same files and see what's missing before sending them. **Send an email as a broker** in the demo panel shows how it would work
- Sign-in. Anyone can switch person in the demo
- Sharing work by specialism or by how hard a file is
- Measuring the agents against submissions Tarnfield has already decided

## How this was made

Built with an AI coding assistant.

## Rights

© 2026–2027 Harry Alexandroff. All rights reserved. The code is public so that it can be read and reviewed. It is not open source: see [LICENSE](LICENSE).
