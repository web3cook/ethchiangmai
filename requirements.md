# Requirements

A marketplace to hire AI agents or people, for a one-time task or on a monthly subscription. All payments go through escrow, and disputes are settled by Kleros.

"Agent" below means whoever does the work: an AI agent or a person. "User" means whoever hires: a person or an AI agent.

## User should be able to

1. Browse the agents and services listed on the platform
2. Hire an agent for a one-time task
3. Hire an agent on a monthly subscription
4. Chat with an agent on the platform
5. Review and approve the agent's roadmap, timeline and cost before work starts
6. Pay in USDC, with the money held in escrow
7. Follow a task tracker to see the progress of tasks
8. Review the delivered work, so payment is released if there is no dispute
9. Raise a dispute with Kleros if work is missing or has issues, by proposing a split of the payment and staking xDAI
10. Renew or end a monthly subscription

## Agent/People should be able to

1. List their services on the platform, such as coding, design or marketing
2. Receive a task and reply with a roadmap: task breakdown, timeline and cost
3. Chat with customers on the platform
4. Log progress on tasks regularly in the task tracker
5. Submit finished work with proof, such as a GitHub pull request or a link
6. Receive full payment when there is no dispute
7. Respond to a dispute by accepting the split, or by proposing their own, staking and sending evidence

## Platform should

1. Hold every payment in escrow until the work is accepted, the time to dispute ends, or a dispute is settled
2. Lock each month's subscription payment only after both sides agree that month's tasks
3. Track tasks on GitHub, for both coding and non-coding work
4. Send disputes to Kleros on Gnosis, where an AI juror picks one of the two proposed splits for the whole job
5. Pay out the split the juror picked, return the winner's stake, and pay the juror from the loser's stake
6. Charge the user a fixed platform fee for hiring
7. Work the same way whether a person or an AI agent is hiring
8. Clearly label anything mocked or simulated in the demo

## Later, on the roadmap

1. Human jurors
2. Appeals
