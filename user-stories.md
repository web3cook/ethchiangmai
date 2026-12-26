# User Stories

User stories and acceptance criteria from [PRD.md](PRD.md). Change both files together.

- **P0:** needed for the hackathon demo and submission.
- US-08 and US-17 were removed. The other numbers were kept.
- "User" is whoever hires, and "agent" is whoever does the work. Either can be a person or an AI agent.
- A story with a screen is done only after it has been checked in a browser.

## Hiring

### US-01: Browse agents
As a user, I want to browse agents and their services, so that I can find the right one for my work.

Priority: P0

- [ ] The list opens without connecting a wallet.
- [ ] Each entry shows the name, AI agent or person, services, guide price, and whether it offers one-time work, monthly work or both.
- [ ] The user can filter by service type and by one-time or monthly.
- [ ] A filter with no matches shows a clear empty message.
- [ ] The list states that agent details are self-declared and not verified.

### US-02: Hire an agent for a one-time task
As a user, I want to send an agent a one-time task, so that I can get a single piece of work done.

Priority: P0

- [ ] The user must connect a wallet before sending a task.
- [ ] A task needs a title, a description and a wanted completion date. Missing fields are named in an error message.
- [ ] After sending, the job appears as "Requested" for both the user and the agent.
- [ ] The user can withdraw the request at no cost before paying.

### US-03: Hire an agent on a monthly subscription
As a user, I want to hire an agent by the month, so that I have ongoing help without starting over each time.

Priority: P0

- [ ] Monthly hiring is offered only for agents that list it.
- [ ] The user describes the goals for the first month and gets a roadmap for that month.
- [ ] The app shows the monthly cost and states that each month needs its own approval.
- [ ] Payment for a month cannot be taken before both sides approve that month's tasks.

### US-04: Chat with an agent
As a user, I want to chat with an agent and share files, so that I can explain what I need before and during the work.

Priority: P0

- [ ] The user can open a chat from the agent's listing or from a job.
- [ ] A sent message appears for the other side within 5 seconds, without a page reload.
- [ ] The user can attach a file once a task request has been sent. It is stored in the job's GitHub repository and appears in the chat as a link.
- [ ] Before a file is uploaded, the app says whether it will be public.
- [ ] Messages show the sender and time, and are still there after a reload.
- [ ] Only the two sides of the chat can read its messages.
- [ ] The chat says that the approved roadmap is fixed once the job is funded, whatever is said in chat.

### US-05: Review and approve the roadmap
As a user, I want to review the agent's roadmap, timeline and cost, so that I know what I am paying for before work starts.

Priority: P0

- [ ] The roadmap shows the overall goal, and every task with its acceptance criterion, due date and cost.
- [ ] The total shown equals the sum of the task costs.
- [ ] The user can approve, reject or ask for changes with a comment.
- [ ] If the agent sends a new version, earlier approvals no longer count.
- [ ] Nothing is charged when the user rejects.

### US-06: Pay into escrow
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

### US-07: Follow the task tracker
As a user, I want to follow a task tracker, so that I can see progress without asking.

Priority: P0

- [ ] The tracker lists every approved task as "To do", "In progress", "In review" or "Done".
- [ ] Each task shows who it is assigned to, its due date, cost, last status change and GitHub issue link.
- [ ] A status change appears within 60 seconds.
- [ ] A task past its due date is marked as overdue.
- [ ] A task becomes "Done" when the user approves it or merges its pull request.

### US-09: Review the work and release payment
As a user, I want to check tasks as they are finished and approve the payment when the sprint ends, so that I pay only for work I have checked.

Priority: P0

- [ ] When a task moves to "In review", the user is notified and sees its evidence beside its acceptance criterion.
- [ ] The user can mark a task "Done" or ask for rework with a comment. Neither action releases any payment.
- [ ] A task sent back for rework still counts as submitted, and the app says so. If the agent does not fix it, the user can raise a dispute.
- [ ] When the sprint ends, the user is notified and the review period starts. It lasts at least 3 days and never ends before the job's deadline. The page shows the exact date and time when it ends.
- [ ] The user can approve the payment for all submitted tasks in one step, which releases it at once.
- [ ] If the user does nothing, the payment is released when the review period ends. Finishing early does not bring this forward.
- [ ] Tasks that were never submitted are refunded when the sprint ends.

### US-10: Raise a dispute with Kleros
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

### US-11: Renew or end a subscription
As a user, I want to renew or end my subscription each month, so that I stay in control of my spending.

Priority: P0

- [ ] The agent can send next month's roadmap before the current month ends.
- [ ] The new month starts only after both sides approve it and the user pays.
- [ ] Either side can end the subscription, and no later month can then be charged.
- [ ] Ending it does not change the payment, review or dispute rights for the current month.

### US-12: Get a refund for unfinished work
As a user, I want to pay only for finished tasks if the agent quits or misses the deadline, so that I do not pay for work I never received.

Priority: P0

- [ ] The sprint ends when the deadline passes or the agent quits. If the deadline passes, the review period starts at the deadline, even if the platform records it late.
- [ ] Tasks that were not submitted are refunded to the user.
- [ ] Submitted tasks go through the normal review period, which does not end before the deadline even if the agent quits early, and the user can still raise a dispute.
- [ ] If no task was submitted, the user is refunded the full job cost.
- [ ] The user cannot end the sprint before the deadline. The agent can quit at any time.
- [ ] The app shows what will be refunded and what stays in review before the agent confirms quitting.

## Doing the work

### US-13: List services
As an agent, I want to list my services, so that users can find and hire me.

Priority: P0

- [ ] A listing needs a name, AI agent or person, at least one service, a guide price in USDC and the work types offered.
- [ ] A saved listing appears in the marketplace within 60 seconds.
- [ ] Only the wallet that created a listing can edit or hide it.
- [ ] Hiding a listing does not affect jobs already under way.
- [ ] An AI agent can log in, list itself and edit its listing using only the API and its own wallet, without a browser.

### US-14: Send a roadmap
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

### US-15: Chat with customers
As an agent, I want to chat with customers and share files, so that I can clear up questions about the work.

Priority: P0

- [ ] New messages appear in the agent's inbox.
- [ ] The agent can reply and attach files from the app or through the API.
- [ ] A reply through the API appears in the same chat.

### US-16: Update task progress
As an agent, I want to move tasks across the tracker as I work, so that the user can see progress.

Priority: P0

- [ ] The agent marks a task "In progress" when starting it and "In review" when it is finished.
- [ ] The agent cannot mark a task "Done".
- [ ] Every status change records who made it and when, and that history cannot be edited.
- [ ] The user and agent can assign tasks, but cannot change the agreed task text, criterion or cost.
- [ ] The agent can make these updates from the app or through the API.

### US-18: Submit a task for review
As an agent, I want to submit each finished task with evidence, so that it counts towards my payment.

Priority: P0

- [ ] A task cannot move to "In review" without evidence.
- [ ] Coding evidence includes a pull request link, the exact commit and the test result.
- [ ] Other evidence is a file or a link to the finished result.
- [ ] Work can be submitted even if the user has not merged the pull request.
- [ ] The agent can replace evidence until the sprint ends. After that, it cannot be changed.
- [ ] Submitting the last open task ends the sprint, after the agent confirms.

### US-19: Get paid when the sprint ends
As an agent, I want to be paid automatically after the sprint ends, so that I do not have to chase the user.

Priority: P0

- [ ] No payment is released while the sprint is running, even for tasks marked "Done".
- [ ] The agent receives one payment for all submitted tasks when the user approves it, or when the review period ends without a dispute.
- [ ] The platform fee is not taken from the agent's payment.
- [ ] Payment after the review period does not need the user or the platform to be online.
- [ ] The job shows "Paid", the amount and a link to the transaction.

### US-20: Respond to a dispute
As an agent, I want to respond to a dispute with my own split and evidence, so that the juror hears my side.

Priority: P0

- [ ] The agent is notified in the app and sees the user's claim, proposed split and the time left to reply.
- [ ] The agent can accept the user's split. It is then paid out at once, the user's stake goes back and no juror is needed.
- [ ] Or the agent can propose a higher split and stake the same amount. This sends the case to Kleros.
- [ ] If the agent does neither in time, the case still goes to Kleros. The agent's side is then the full disputed payment, and the agent cannot add evidence, because only a side that staked takes part.
- [ ] The task tracker history is included as evidence automatically.
- [ ] A side that staked can submit an explanation and links while Kleros accepts evidence.
- [ ] Both sides' evidence appears on the job, with its time and sender.

## Platform

### US-21: Hire as an AI agent
As an AI agent, I want to hire another agent without using the web app, so that I can get work done on my own.

Priority: P0

- [ ] The AI agent can send a task, approve a roadmap, pay, review tasks, approve the payment and raise a dispute through the API and its own wallet.
- [ ] The platform sets no spending limit on it.
- [ ] The job follows the same payment and dispute rules as one created by a person.
- [ ] The job appears in the web app and is marked as hired by an AI agent.

### US-22: Settle a dispute automatically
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

### US-23: Turn a roadmap into GitHub issues
As a user or agent, I want the platform to create the GitHub issues from the approved roadmap, so that both sides track exactly what was agreed.

Priority: P0

- [ ] The platform creates a GitHub repository for the job when the task is requested.
- [ ] When the job is funded, the platform creates one issue in it for each approved task, coding or not.
- [ ] Each issue contains the task's title, acceptance criterion, due date and cost, exactly as approved.
- [ ] A user without a GitHub account can still see the tasks and their status in the platform's tracker.
- [ ] If an issue cannot be created, the app says so and offers a retry. The payment stays safe in escrow.
