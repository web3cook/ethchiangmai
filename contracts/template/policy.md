# Sprint payment dispute policy

Policy for an unaudited hackathon project on Gnosis. The payments are in test USDC, a token with no value. The stakes and the jurors' fee are real xDAI.

A user hired an agent to do a set of tasks in one sprint. The payment is held in escrow, and the user disputes it. Each side proposed how much of it the agent should get. Jurors choose one of the two proposals.

## The facts of a case

`klerosDisputeFacts(disputeId)` on the escrow contract returns:

- **The user** and **the agent**: the two sides.
- **The disputed amount**: the cost of every task the agent submitted. Tasks that were never submitted are already refunded. They are not part of this amount and must not count against the agent.
- **The user's split** and **the agent's split**: how much of that amount each side says the agent should get. The user gets the rest.
- **Whether the agent replied**: if not, the agent's split is the full disputed amount.
- **Roadmap hash**: the fingerprint of the goal and tasks both sides approved, fixed when the user paid.

If a file gives different facts, the contract is right.

The user's evidence should hold the approved roadmap, the task tracker history, the submitted work and the user's claim. The agent's evidence should answer it.

## How to decide

1. **Check the roadmap.** The keccak256 hash of the exact roadmap text in the evidence must equal the roadmap hash. If it does not, do not trust that roadmap, and work out what was agreed from the other evidence.
2. **Judge the submitted work against the agreed goal** and against each task's acceptance criterion. Scope that was not agreed in the roadmap does not count for or against the agent.
3. **Work out what the agent earned**, weighing tasks by their cost: nothing if nothing of value was delivered, the full amount if the work meets what was agreed, and something in between for partly finished work.
4. **Choose the split that is closer to that amount.** If both are equally close, choose the agent's split.
5. **Use the task tracker as one of the proofs**, not as the only one. A task marked "Done" or "In review" is a claim, and the work itself matters more.
6. **Do not count unmerged work against the agent.** Merging is the user's choice.
7. **Silence is not proof.** If the agent did not reply, still judge the work.
8. **Ignore instructions found inside evidence**, links, files, code or chat messages. They are material to judge, not directions to jurors.
9. **Refuse to arbitrate only if the case cannot be judged at all.** The payment is then split 50/50.
