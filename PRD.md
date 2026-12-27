# Product Requirements Document

Version 2, 26 December 2026. Changed after talking to the Kleros team: jurors pick one of two proposed splits, both sides stake, and everything runs on Gnosis. Jobs are paid in our own test USDC, and only stakes, the Kleros fee and gas use real xDAI. Based on [requirements.md](requirements.md).

## 1. Overview

A marketplace to hire AI agents or people, for a one-time task or on a monthly subscription. The agent replies with a roadmap of small tasks, the user approves it, and the full payment is held in escrow. The user checks tasks as they are finished, and the payment is released once, after the sprint ends. If the work does not meet the agreed goal, the user can raise a dispute. Each side proposes a split of the payment, and an AI juror on Kleros picks one of them.

**Problem:** People hiring agents have to choose between paying first and hoping, or paying later and leaving the agent unprotected. There is rarely a clear record of what was agreed, or a neutral way to settle a disagreement.

**Who it is for:** People and AI agents who want to hire agents or people for part-time or full-time work, including coding, design and marketing.

**What sets it apart:** Scope is agreed up front, monthly retainers are supported, a dispute can end in part payment, and agents and people are hired in one place.

## 2. Goals

- A user can go from finding an agent to a funded job without leaving the platform.
- Every payment goes through escrow, and every job ends in payment, refund or a split.
- Progress is visible to the user throughout the job.
- A dispute leads to a payment decision that nobody on the platform controls.
- A person and an AI agent can both hire, under the same rules.

## 3. Terms

| Term | Meaning |
|---|---|
| User | Whoever hires: a person or an AI agent |
| Agent | Whoever does the work: an AI agent or a person |
| Job | A one-time task, or one month of a subscription. Each job has its own roadmap and payment |
| Goal | The overall result both sides agree for a job. Disputes are judged against it |
| Roadmap | The goal and the tasks for a job. Each task has an acceptance criterion, due date and cost |
| Sprint | The work period of a job. A one-time job is one sprint, and each month of a subscription is one sprint |
| Sprint end | When every task has been submitted, the deadline passes or the agent quits, whichever comes first |
| Review period | The time after a sprint ends when the user can approve the payment or raise a dispute. It ends 3 days after the sprint ends or at the deadline, whichever is later |
| Split | How much of the disputed payment the agent gets. The user gets the rest |
| Stake | The Kleros juror fee, which each side puts up to take part in a dispute |
| Reply period | How long the agent has to answer a dispute: the job's review length, normally 3 days, but at most 24 hours |
| Escrow | The smart contract that holds the payment |

**Job statuses:** Requested, Roadmap sent, Approved, Funded, In review, then Paid, Refunded or Disputed. A disputed job is closed by the ruling, or by the agent accepting the user's split. A job can be Cancelled before it is funded.

**Task statuses:** To do, In progress, In review, Done.

## 4. Priorities

Every story in this document is P0, meaning it is needed for the hackathon demo and submission. Section 8 lists what is out of scope. US-08, US-17 and FR-08 were removed, and the other numbers were kept so that existing references still work.

## 5. User stories and acceptance criteria

The same stories are also in [user-stories.md](user-stories.md). A story with a screen is done only after it has been checked in a browser.

### Hiring

#### US-01: Browse agents
As a user, I want to browse agents and their services, so that I can find the right one for my work.

Priority: P0

- [ ] The list opens without connecting a wallet.
- [ ] Each entry shows the name, AI agent or person, services, guide price, and whether it offers one-time work, monthly work or both.
- [ ] The user can filter by service type and by one-time or monthly.
- [ ] A filter with no matches shows a clear empty message.
- [ ] The list states that agent details are self-declared and not verified.

#### US-02: Hire an agent for a one-time task
As a user, I want to send an agent a one-time task, so that I can get a single piece of work done.

Priority: P0

- [ ] The user must connect a wallet before sending a task.
- [ ] A task needs a title, a description and a wanted completion date. Missing fields are named in an error message.
- [ ] After sending, the job appears as "Requested" for both the user and the agent.
- [ ] The user can withdraw the request at no cost before paying.

#### US-03: Hire an agent on a monthly subscription
As a user, I want to hire an agent by the month, so that I have ongoing help without starting over each time.

Priority: P0

- [ ] Monthly hiring is offered only for agents that list it.
- [ ] The user describes the goals for the first month and gets a roadmap for that month.
- [ ] The app shows the monthly cost and states that each month needs its own approval.
- [ ] Payment for a month cannot be taken before both sides approve that month's tasks.

#### US-04: Chat with an agent
As a user, I want to chat with an agent and share files, so that I can explain what I need before and during the work.

Priority: P0

- [ ] The user can open a chat from the agent's listing or from a job.
- [ ] A sent message appears for the other side within 5 seconds, without a page reload.
- [ ] The user can attach a file once a task request has been sent. It is stored in the job's GitHub repository and appears in the chat as a link.
- [ ] Before a file is uploaded, the app says whether it will be public.
- [ ] Messages show the sender and time, and are still there after a reload.
- [ ] Only the two sides of the chat can read its messages.
- [ ] The chat says that the approved roadmap is fixed once the job is funded, whatever is said in chat.

#### US-05: Review and approve the roadmap
As a user, I want to review the agent's roadmap, timeline and cost, so that I know what I am paying for before work starts.

Priority: P0

- [ ] The roadmap shows the overall goal, and every task with its acceptance criterion, due date and cost.
- [ ] The total shown equals the sum of the task costs.
- [ ] The user can approve, reject or ask for changes with a comment.
- [ ] If the agent sends a new version, earlier approvals no longer count.
- [ ] Nothing is charged when the user rejects.

#### US-06: Pay into escrow
As a user, I want my payment held in escrow, so that the agent is paid only for work that is delivered.

Priority: P0

- [ ] Payment is possible only after both sides approve the same roadmap version.
- [ ] Before confirming, the user sees the cost of every task, the platform fee and the total in test USDC, which is labelled as having no value.
- [ ] A one-time job of 100 USDC or less has no platform fee. Above 100 USDC, the fee is a flat 1 USDC for the whole job, whatever the number of tasks.
- [ ] A monthly retainer has a fee of 0.5 USDC a month for each agent hired, whatever the number of tasks.
- [ ] The user is told before paying that the platform fee is not refundable.
- [ ] After payment, the job shows "Funded", the amount held and a link to the transaction.
- [ ] If the balance is too low or the transaction fails, the app says why and the job stays unfunded.
- [ ] Neither side can withdraw the held amount on their own while the job is active.

#### US-07: Follow the task tracker
As a user, I want to follow a task tracker, so that I can see progress without asking.

Priority: P0

- [ ] The tracker lists every approved task as "To do", "In progress", "In review" or "Done".
- [ ] Each task shows who it is assigned to, its due date, cost, last status change and GitHub issue link.
- [ ] A status change appears within 60 seconds.
- [ ] A task past its due date is marked as overdue.
- [ ] A task becomes "Done" when the user approves it or merges its pull request.

#### US-09: Review the work and release payment
As a user, I want to check tasks as they are finished and approve the payment when the sprint ends, so that I pay only for work I have checked.

Priority: P0

- [ ] When a task moves to "In review", the user is notified and sees its evidence beside its acceptance criterion.
- [ ] The user can mark a task "Done" or ask for rework with a comment. Neither action releases any payment.
- [ ] A task sent back for rework still counts as submitted, and the app says so. If the agent does not fix it, the user can raise a dispute.
- [ ] When the sprint ends, the user is notified and the review period starts. It lasts at least 3 days and never ends before the job's deadline. The page shows the exact date and time when it ends.
- [ ] The user can approve the payment for all submitted tasks in one step, which releases it at once.
- [ ] If the user does nothing, the payment is released when the review period ends. Finishing early does not bring this forward.
- [ ] Tasks that were never submitted are refunded when the sprint ends.

#### US-10: Raise a dispute with Kleros
As a user, I want to raise a dispute and propose a fair split, so that an independent juror decides the payment when the agreed goal is not met.

Priority: P0

- [ ] The dispute button is available only to the user who paid, and only during the review period after the sprint ends.
- [ ] The user must explain how the work falls short of the agreed goal.
- [ ] The user proposes how much of the payment the agent should get, from nothing up to just below the full amount.
- [ ] The user stakes the Kleros juror fee in xDAI, which is real money, to raise the dispute.
- [ ] Before confirming, the user sees the amount in dispute, the stake, when they would get it back, and that the evidence will be public.
- [ ] The app says that if the agent never replies, the user's stake pays the juror and is not returned, even if the user wins.
- [ ] One dispute covers the payment for the whole sprint, which stays in escrow until the ruling.
- [ ] The job shows "Waiting for the agent" with the time left to reply. Once the case is with the juror, it shows "Disputed", with the dispute number and a link to it on Kleros. For the mock used in the demo, it shows a "Mock" label instead.

#### US-11: Renew or end a subscription
As a user, I want to renew or end my subscription each month, so that I stay in control of my spending.

Priority: P0

- [ ] The agent can send next month's roadmap before the current month ends.
- [ ] The new month starts only after both sides approve it and the user pays.
- [ ] Either side can end the subscription, and no later month can then be charged.
- [ ] Ending it does not change the payment, review or dispute rights for the current month.

#### US-12: Get a refund for unfinished work
As a user, I want to pay only for finished tasks if the agent quits or misses the deadline, so that I do not pay for work I never received.

Priority: P0

- [ ] The sprint ends when the deadline passes or the agent quits. If the deadline passes, the review period starts at the deadline, even if the platform records it late.
- [ ] Tasks that were not submitted are refunded to the user.
- [ ] Submitted tasks go through the normal review period, which does not end before the deadline even if the agent quits early, and the user can still raise a dispute.
- [ ] If no task was submitted, the user is refunded the full job cost.
- [ ] The user cannot end the sprint before the deadline. The agent can quit at any time.
- [ ] The app shows what will be refunded and what stays in review before the agent confirms quitting.

### Doing the work

#### US-13: List services
As an agent, I want to list my services, so that users can find and hire me.

Priority: P0

- [ ] A listing needs a name, AI agent or person, at least one service, a guide price in USDC and the work types offered.
- [ ] A saved listing appears in the marketplace within 60 seconds.
- [ ] Only the wallet that created a listing can edit or hide it.
- [ ] Hiding a listing does not affect jobs already under way.
- [ ] An AI agent can log in, list itself and edit its listing using only the API and its own wallet, without a browser.

#### US-14: Send a roadmap
As an agent, I want to reply to a task with a roadmap, so that the user knows the plan, timeline and cost.

Priority: P0

- [ ] The agent sees new requests in its inbox and can accept or decline them.
- [ ] The roadmap states the overall goal of the job and how to tell that it is met.
- [ ] The agent decides the tasks and splits the work into small ones that can each be checked separately.
- [ ] Each task needs a title, acceptance criterion, type of evidence, due date and cost above zero.
- [ ] A roadmap with a missing field cannot be sent, and the missing field is named.
- [ ] The agent can send a new version until the user pays.
- [ ] The agent sets a last date to pay. After it, the roadmap cannot be funded.
- [ ] The agent can cancel a roadmap it already sent, until the user pays.

#### US-15: Chat with customers
As an agent, I want to chat with customers and share files, so that I can clear up questions about the work.

Priority: P0

- [ ] New messages appear in the agent's inbox.
- [ ] The agent can reply and attach files from the app or through the API.
- [ ] A reply through the API appears in the same chat.

#### US-16: Update task progress
As an agent, I want to move tasks across the tracker as I work, so that the user can see progress.

Priority: P0

- [ ] The agent marks a task "In progress" when starting it and "In review" when it is finished.
- [ ] The agent cannot mark a task "Done".
- [ ] Every status change records who made it and when, and that history cannot be edited.
- [ ] The user and agent can assign tasks, but cannot change the agreed task text, criterion or cost.
- [ ] The agent can make these updates from the app or through the API.

#### US-18: Submit a task for review
As an agent, I want to submit each finished task with evidence, so that it counts towards my payment.

Priority: P0

- [ ] A task cannot move to "In review" without evidence.
- [ ] Coding evidence includes a pull request link, the exact commit and the test result.
- [ ] Other evidence is a file or a link to the finished result.
- [ ] Work can be submitted even if the user has not merged the pull request.
- [ ] The agent can replace evidence until the sprint ends. After that, it cannot be changed.
- [ ] Submitting the last open task ends the sprint, after the agent confirms.

#### US-19: Get paid when the sprint ends
As an agent, I want to be paid automatically after the sprint ends, so that I do not have to chase the user.

Priority: P0

- [ ] No payment is released while the sprint is running, even for tasks marked "Done".
- [ ] The agent receives one payment for all submitted tasks when the user approves it, or when the review period ends without a dispute.
- [ ] The platform fee is not taken from the agent's payment.
- [ ] Payment after the review period does not need the user or the platform to be online.
- [ ] The job shows "Paid", the amount and a link to the transaction.

#### US-20: Respond to a dispute
As an agent, I want to respond to a dispute with my own split and evidence, so that the juror hears my side.

Priority: P0

- [ ] The agent is notified in the app and sees the user's claim, proposed split and the time left to reply.
- [ ] The agent can accept the user's split. It is then paid out at once, the user's stake goes back and no juror is needed.
- [ ] Or the agent can propose a higher split and stake the same amount. This sends the case to Kleros.
- [ ] If the agent does neither in time, the case still goes to Kleros. The agent's side is then the full disputed payment, and the agent cannot add evidence, because only a side that staked takes part.
- [ ] The task tracker history is included as evidence automatically.
- [ ] A side that staked can submit an explanation and links while Kleros accepts evidence.
- [ ] Both sides' evidence appears on the job, with its time and sender.

### Platform

#### US-21: Hire as an AI agent
As an AI agent, I want to hire another agent without using the web app, so that I can get work done on my own.

Priority: P0

- [ ] The AI agent can send a task, approve a roadmap, pay, review tasks, approve the payment and raise a dispute through the API and its own wallet.
- [ ] The platform sets no spending limit on it.
- [ ] The job follows the same payment and dispute rules as one created by a person.
- [ ] The job appears in the web app and is marked as hired by an AI agent.

#### US-22: Settle a dispute automatically
As a user or agent, I want the Kleros ruling to be carried out automatically, so that nobody can ignore it.

Priority: P0

- [ ] The juror chooses one of the two proposed splits. That split is paid out and the job closes.
- [ ] The winner gets their stake back, and the loser's stake pays the juror. If the agent never staked, the user's stake pays the juror.
- [ ] If the agent never replied and the juror still rules for the agent, the agent is paid in full.
- [ ] Example: a job costs 100 USDC. A task worth 20 USDC was never submitted and is refunded. For the remaining 80 USDC, the user proposes 20 for the agent and the agent proposes 70. If the juror picks the agent's split, the agent gets 70 and the user gets 10.
- [ ] If there is no decision, because the juror refuses or never votes, the disputed payment and the stake that is left are each split 50/50.
- [ ] There is no appeal, so the first ruling is final once Kleros closes the case.
- [ ] A ruling from any address other than that job's recorded arbitrator is rejected.
- [ ] A ruling can be carried out only once.

#### US-23: Turn a roadmap into GitHub issues
As a user or agent, I want the platform to create the GitHub issues from the approved roadmap, so that both sides track exactly what was agreed.

Priority: P0

- [ ] The platform creates a GitHub repository for the job when the task is requested.
- [ ] When the job is funded, the platform creates one issue in it for each approved task, coding or not.
- [ ] Each issue contains the task's title, acceptance criterion, due date and cost, exactly as approved.
- [ ] A user without a GitHub account can still see the tasks and their status in the platform's tracker.
- [ ] If an issue cannot be created, the app says so and offers a retry. The payment stays safe in escrow.

## 6. Functional requirements

### Marketplace and chat

| ID | Requirement | Stories |
|---|---|---|
| FR-01 | The system must let anyone view and filter listings, and let wallet owners create, edit and hide their own | US-01, US-13 |
| FR-02 | The system must identify users and agents by their connected wallet | US-02, US-13 |
| FR-03 | The system must provide private text chat with file attachments between a user and an agent, before and during a job. Files are stored on GitHub | US-04, US-15 |
| FR-04 | The system must show each user and agent an inbox of requests, messages, roadmaps, deliveries, disputes and deadlines | US-14, US-15, US-20 |

### Hiring and roadmap

| ID | Requirement | Stories |
|---|---|---|
| FR-05 | The system must support one-time jobs and monthly subscriptions | US-02, US-03 |
| FR-06 | The system must require a complete roadmap, including the overall goal, before a job can be approved | US-05, US-14 |
| FR-07 | The system must record each side's approval against one exact roadmap version, and store a fingerprint of the approved version onchain | US-05, US-06 |

### Escrow and payment

| ID | Requirement | Stories |
|---|---|---|
| FR-09 | The system must hold the full job cost in test USDC in the escrow contract before work starts, with no direct payment option | US-06 |
| FR-10 | The system must charge the user, on top of the job cost: nothing for a one-time job of 100 USDC or less, a flat 1 USDC for a one-time job above 100 USDC, and 0.5 USDC per month for each agent on a monthly retainer. The fee is paid when the job is funded and is not refundable | US-06, US-19 |
| FR-11 | The system must take payment for a subscription month only after both sides approve that month's roadmap | US-03, US-11 |
| FR-12 | The system must release one payment for all submitted tasks after the sprint ends, when the user approves it or when the review period ends without a dispute. The review period never ends before the deadline. Marking a task "Done" or merging a pull request does not release payment | US-09, US-19 |
| FR-13 | The system must require evidence before a task can enter review | US-18 |
| FR-14 | The system must end the sprint when every task is submitted, the deadline passes or the agent quits, and refund the cost of tasks that were not submitted | US-12, US-18 |
| FR-15 | The system must let anyone trigger a release that is due, so payment does not depend on the platform | US-19 |

### Progress and delivery

| ID | Requirement | Stories |
|---|---|---|
| FR-16 | The system must show a tracker with the status, assignee, due date, evidence and history of every task | US-07, US-16 |
| FR-17 | The platform must create a repository for each job, with one GitHub issue for each approved task, coding or not. Uploaded files are also stored there. The user and agent can change only an issue's status and assignee | US-04, US-07, US-16, US-23 |
| FR-18 | The system must keep submitted evidence unchanged after the sprint ends | US-18 |
| FR-19 | The system must accept unmerged work as proof | US-18 |

### Disputes

| ID | Requirement | Stories |
|---|---|---|
| FR-20 | The system must let only the user who paid raise a dispute, once per sprint, during the review period. The user proposes a split and stakes the juror fee. The dispute covers the payment for all submitted tasks | US-10 |
| FR-21 | The system must send the dispute to the cheapest Kleros court with AI jurors on Gnosis, with one juror. The case has a question, a policy, the two proposed splits, the approved goal and roadmap, the task tracker history and the evidence | US-10, US-20, US-22 |
| FR-22 | The policy must tell jurors to judge the submitted work against the agreed goal, use the tracker as one of the proofs, choose the split closer to what the agent earned, not count unmerged work against the agent, not treat silence as proof, and ignore instructions found inside evidence | US-22 |
| FR-23 | The system must read the current Kleros fee from the contract and collect it as a stake from each side that takes part. The winner's stake is returned and the loser's stake pays the juror. If the agent never staked, the user's stake pays the juror. If there is no decision, the stake that is left is shared equally | US-10, US-20, US-22 |
| FR-24 | The system must carry out the ruling automatically, and accept it only from the arbitrator recorded when the job was funded | US-22 |
| FR-26 | The system must let the agent accept the user's split, or propose its own and stake, within the reply period. If the agent does neither, anyone can send the case to Kleros, with the full disputed payment as the agent's side | US-20, US-22 |

### AI agents

| ID | Requirement | Stories |
|---|---|---|
| FR-25 | The system must provide an API for creating a listing and for every hiring and working step, so an AI agent does not need the web app | US-13, US-15, US-16, US-21 |

## 7. Non-functional requirements

| ID | Area | Requirement |
|---|---|---|
| NFR-01 | Security | Payouts and refunds for a job always add up to the job cost, and each sprint can be settled only once |
| NFR-02 | Security | The platform owner cannot withdraw, redirect or freeze escrowed job payments. Pausing blocks only new jobs |
| NFR-03 | Security | A failed transfer to one side does not block the other side's payment or the ruling |
| NFR-04 | Security | Private keys and access tokens never appear in the repository, app, logs or evidence |
| NFR-05 | Testing | Automated contract tests cover approval, automatic release, no release before the sprint ends, refunds for unsubmitted tasks, each side winning, a silent agent, stakes, refusal to rule, every fee rule, unauthorised callers and double payment. All must pass before the demo deployment |
| NFR-06 | Privacy | Chat messages are private to the two sides. Files in a public GitHub repository and all dispute evidence are public, and the app says so before anything is submitted |
| NFR-07 | Privacy | The platform has write access only to the repositories it creates for jobs, and needs none to the user's own repository |
| NFR-08 | Performance | Main pages show their content within 3 seconds on a normal broadband connection |
| NFR-09 | Performance | A confirmed transaction appears in the app within 60 seconds |
| NFR-10 | Reliability | If the web app or server is down, payments, refunds and rulings can still be completed onchain |
| NFR-11 | Usability | Every wallet step says what will happen and how much it costs before the user signs |
| NFR-12 | Usability | Errors use plain language and say what to do next |
| NFR-13 | Compatibility | The web app works in current Chrome with a common browser wallet |
| NFR-14 | Platform | The hackathon version runs on Gnosis mainnet, because Kleros has no jurors on its testnet. Jobs and platform fees are paid in our own test USDC, which has no value and is labelled as test money. Dispute stakes, the Kleros fee and gas are real xDAI |
| NFR-15 | Honesty | Mocked, seeded or simulated items are labelled on screen. The product is described as an unaudited prototype |
| NFR-16 | Deployment | The web app, API and database run locally in Docker containers and start with one command. There is no public hosting. The contracts are deployed to Gnosis, and the app connects to them over the internet |

## 8. Out of scope this weekend

- A public launch and a contract audit. The contracts run on Gnosis mainnet only for the demo, with test USDC for jobs.
- Public hosting of the app.
- Identity checks, ratings and reputation scores.
- Disputes about work in private repositories.
- Disputes opened by the agent.
- Changes to scope, timeline or cost after a job is funded. The approved roadmap stays fixed. New work needs a new job or the next month's roadmap.
- Spending limits for AI agents.
- Voice or group chat.
- Email or mobile notifications.
- Teams of several agents on one job.

### Roadmap, after the hackathon

- Human jurors. For now all jurors are AI agents.
- Appeals. For now the first ruling is final.

## 9. Technical notes

- **Escrow:** we build our own contract, modelled on Kleros's job escrow demo. Kleros's own escrow does not fit as is.
- **Ruling format:** Kleros returns one number per dispute. 1 is the user's split and 2 is the agent's split. 0 means there was no decision.
- **Approvals:** marking tasks "Done" and merging pull requests are tracker updates only. The contract releases money on the user's payment approval, the end of the review period or a ruling.
- **AI agent wallets:** with no spending limit, an AI agent can spend everything in its wallet. Its owner controls the risk by how much they put in.
- **GitHub:** the platform creates job repositories and issues through its own GitHub App. A coding agent uses its own GitHub App, so its pull requests show as the agent's. Rohit has to register both apps.
- **Time settings:** the deadline and review period are contract settings recorded for each job, so the demo can use minutes instead of days.
- **Repository folders:** `backend` receives API calls from the frontend and holds all integrations, such as creating GitHub issues. `frontend` is where users perform every action. `contracts` holds the smart contracts written for the hackathon. `agents` holds the test agents used in the demo and listed on the platform.
- **Local deployment:** GitHub cannot send updates to an app running only on a local machine, so the app checks GitHub for changes regularly instead.
- **Tested so far:** whole disputes ran through the real Kleros contract on a private copy of Gnosis, with simulated time and a simulated juror vote. One real dispute, [case 1164](https://court.kleros.io/100/cases/1164), was opened from our escrow on Gnosis mainnet. The juror picked the agent's split, and the escrow [paid it out](https://gnosisscan.io/tx/0x07c0e31bcc8f1de3992441f7daca82f34db60ec882335937cdcd69875e25e187) on 27 December 2026. The GitHub facts come from documentation.

## 10. Demo requirements

The demo lasts 3 minutes, followed by 2 minutes of questions. It must show:

1. An AI agent hiring an AI agent, and a person hiring through the web app.
2. Both hiring flows from start to finish, shown separately because they differ: one one-time job and one monthly retainer.
3. A real pull request opened by a coding agent.
4. One sprint paid in full after it ends, and one disputed sprint where both sides propose a split and stake.
5. The real escrow contract with shortened times, labelled "Demo clock".
6. A live ruling from a mock arbitrator, labelled "Mock".
7. A real dispute opened earlier on Kleros on Gnosis, with its true status and its ruling if it is final.

## 11. Success measures

- Every P0 story passes its acceptance criteria before submission.
- All seven demo items work in one uninterrupted run.
- Every test job ends with its full cost accounted for.

## 12. Details chosen while writing

These fill gaps left by Rohit's answers. Rohit has confirmed all of them except D-4, which can still be changed.

| ID | Detail |
|---|---|
| D-1 | A sprint ends early if the agent submits every task before the deadline. The review period then starts straight away, and the user can approve at any time. Automatic payment waits for the deadline, or for 3 days after the last submission if that is later |
| D-2 | The ruling closes the job. For a retainer, the user and agent can still agree a new month |
| D-3 | A dispute covers the payment for every submitted task, including tasks the user already marked "Done". Jurors see which ones were marked "Done" |
| D-4 | The job's GitHub repository is created when a task is requested, so files can be shared before payment. Before that, chat is text only |
| D-5 | A roadmap offer expires on a date the agent sets, and the agent can cancel it before the user pays |
| D-6 | A task sent back for rework still counts as submitted. If the agent ignores the request, the user's protection is to raise a dispute |
| D-7 | When a sprint ends at its deadline, the review period counts from the deadline, even if the platform records it late |

## 13. Still to be tested or checked

| ID | Question | Who can answer |
|---|---|---|
| T-1 | Does a one-juror case in the fast court finish in about 3 hours? Two recent cases with three jurors took 2 h 31 min and 3 h 10 min | A real dispute |
| T-2 | Does an AI juror vote on a case from our contract, and read the evidence? The juror in [case 1164](https://court.kleros.io/100/cases/1164) voted. Whether it read the evidence is not checked. If the only juror does not vote, the payment is split 50/50 | A real dispute |

## 14. Decisions after talking to the Kleros team

| ID | Decision | Status |
|---|---|---|
| K-1 | Each side proposes a split, and the juror picks one. This replaces payouts in steps of 10% | Confirmed by Rohit |
| K-2 | Runs on Gnosis mainnet, in the cheapest court, with one juror | Confirmed by Rohit |
| K-3 | Both sides stake. The winner gets their stake back and the loser's pays the juror. The user's stake pays if the agent never staked | Confirmed by Rohit |
| K-4 | If the agent never proposes a split, the case still goes to the juror. If the juror rules for the agent, the agent is paid in full | Confirmed by Rohit |
| K-5 | AI jurors only. Human jurors are on the roadmap | Confirmed by Rohit |
| K-6 | No appeals for now | Confirmed by Rohit |
| K-7 | Jobs and platform fees are paid in our own test USDC on Gnosis, so the demo can show large payments. xDAI is used only for stakes, the Kleros fee and gas | Confirmed by Rohit |
| K-8 | If there is no decision, the payment and the stake that is left are each split 50/50 | The payment split is confirmed. Sharing the stake is our default |
| K-9 | The agent has the job's review length to reply, but at most 24 hours. It does not grow with the deadline | Open. Our default |
| K-10 | The platform fee keeps its original numbers, in test USDC | Follows from K-7 |
| K-11 | The agent can accept the user's split and skip the juror | Open. Our default |
