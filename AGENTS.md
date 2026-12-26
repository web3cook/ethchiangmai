# Guidelines for AI agents working on this repository

Read this file first, then [ARCHITECTURE.md](ARCHITECTURE.md), then the user stories for your task in [user-stories.md](user-stories.md).

**Which document wins:** PRD.md, then ARCHITECTURE.md, then this file, then code comments. If two disagree, stop and ask Rohit.

## 1. Stay in your folder

| Folder | Its builder may edit | Reads from other folders |
|---|---|---|
| `backend` | `backend/**` | `contracts/abi`, `contracts/deployments` |
| `frontend` | `frontend/**` | `backend/openapi.yaml`, `contracts/abi`, `contracts/deployments` |
| `contracts` | `contracts/**` | Nothing |
| `agents` | `agents/**` | `backend/openapi.yaml`, `contracts/abi`, `contracts/deployments` |

- Work in one folder per task. Do not fix problems in another folder. Report them.
- Files in the root, such as the documents and `docker-compose.yml`, change only when Rohit asks.

## 2. Changing a shared interface

The shared interfaces are `backend/openapi.yaml`, the contract ABI and the contract events.

1. Only the owning folder's builder edits the file.
2. If you need a change, describe what you need and why. Do not work around it.
3. Once others have started building, prefer adding a field over renaming or removing one.
4. Tell the builders of every folder an interface change affects.

If your code needs something the interface does not have yet, use a fake version inside your own folder and mark it `TODO(interface)`.

## 3. Sharing the code

- Work in the real folders of the main checkout. Do not use git worktrees or separate copies.
- Several builders share this checkout. Touch only your own folder, and do not switch branches, stash or reset.
- **Do not commit, push or open a pull request without Rohit's permission.** When Rohit asks for a push, use a new branch, never `main`.
- Never force-push, and never rewrite `main`.
- Add files by name. Do not use `git add .` or `git add -A`.
- Keep changes small, and name the user story they cover.

## 4. Done means

- The acceptance criteria you worked on pass, and your report lists which ones.
- Type checks, lint and tests for your folder pass. Report real results, including failures.
- New behaviour has a test. Contract changes also test who is not allowed to call the function.
- Screens have been opened in a browser.
- Any new setting is in your folder's `.env.example`, without a real value.
- Your folder's `README.md` says how to run and test it.

Never skip or delete a failing test to make checks pass.

## 5. Secrets and money

- Never put private keys, API keys or tokens in code, documents, logs, tests, compose files or chat. Use `.env` files, which git ignores.
- Never print a secret, even while debugging.
- **This project runs on Gnosis mainnet, so xDAI is real money.** Our test USDC on Gnosis has no value, and must always be labelled as test money. Build and test on a local chain or a private copy of Gnosis, which cost nothing.
- Use only new wallets made for this project, holding small amounts. Use xDAI only for stakes, the Kleros fee and gas. Jobs are paid in test USDC.
- Never send a transaction to Gnosis, deploy, or spend anything until Rohit has agreed to it. Say what it costs first.
- Ask Rohit before creating an account or sending anything outside this repository.

## 6. Honest behaviour

- No fake features, data or results. Label anything mocked or simulated on screen and in the code.
- Do not claim that something works unless you ran it. Say what you did not test.
- Do not guess a product rule. If the PRD does not answer it, ask Rohit.

## 7. Code rules

- TypeScript in strict mode. Avoid `any`.
- Money is an integer: `bigint` in code, a string in JSON. Jobs, platform fees and splits are in test USDC units with 6 decimals. Stakes and the juror fee are in wei of xDAI with 18 decimals. Never mix them.
- Check all input at the API edge. Return the shared error format.
- Any job that repeats, such as reading events or an inbox, must be safe to run twice.
- Name things as the PRD does: user, agent, job, sprint, roadmap, task, review period.
- Add a dependency only when it saves real work, and pin its version.
- Check current documentation for Next.js, Kleros and GitHub before using them. They change often.
- Write plain language in documents and on screens. Do not use em-dashes.

## 8. Starting and finishing a task

**Before you start,** state the folder, the user story, the acceptance criteria you will cover and any interface you need.

**When you finish,** leave a short note for Rohit:

- What now works, and how you checked it.
- What is not done or not tested.
- Any interface change others need to know about.
