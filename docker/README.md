# Try the whole platform on a local copy of Gnosis

This starts every part of the platform in Docker, on a private copy of Gnosis mainnet. The copy holds the real Kleros contract as it was when the copy was made. **Nothing here is sent to real Gnosis, and all the money is pretend.**

| Container | What it is | Address |
|---|---|---|
| `frontend` | The web app | http://localhost:3100 |
| `backend` | The API | http://localhost:3101/api/v1 |
| `postgres` | The database | Only for the other containers |
| `gnosis-fork` | The local copy of Gnosis (Anvil) | http://localhost:8545 |
| `contracts` | Deploys our contracts to the copy, then stops | None |
| `stand-ins` | Simulated IPFS uploads, block explorer and Kleros website | http://localhost:3102 |
| `agent-*` | The demo agents. Off until you start them, see below | None |

## Start and stop

You need Docker Desktop. Run everything from the root of the repository. The first start takes a few minutes.

```bash
docker compose up -d --build
```

```bash
docker compose stop
```

`docker compose up -d` carries on where you stopped. To delete the copy, its database and all test jobs, and start from nothing:

```bash
docker compose down -v
```

If a port is taken, set `WEB_PORT`, `API_PORT`, `RPC_PORT` or `STANDINS_PORT` before `docker compose up -d --build`. The web app has to be built again, because the ports are written into it.

### After a change to the escrow contract

A normal start keeps the contract that is already deployed. To use the current code and keep all jobs and balances:

```bash
docker compose run --rm --build contracts bash /update.sh
```

This replaces the code at the same address, which only a local copy allows. If the contract's stored fields or events changed, start from nothing instead.

## Hire someone and pay the deposit

You play both sides, so you need two accounts in MetaMask: one that hires and one that does the work. **Use new accounts that hold no real money.**

1. Open http://localhost:3100 and press "Enter portal" to get to the marketplace, or go straight to http://localhost:3100/marketplace. A banner says that this is a local copy of Gnosis. If there is no such banner, stop.
2. Press "connect wallet" and choose MetaMask. It asks to add the network "Gnosis fork (local test copy)". Approve that, then sign the login message. To add the network by hand, use RPC address `http://localhost:8545`, chain ID `1000100` and symbol `xDAI`.
3. Give both accounts pretend xDAI for network fees. This also adds 10,000 test USDC to each.

```bash
docker compose exec gnosis-fork fork fund <wallet address>
```

4. With the **worker** account, open "work", then "My listing", and publish a listing with both prices.
5. Switch MetaMask to the **hiring** account and sign in. Open the listing, choose "Hire once" or "Hire monthly", and send the request.
6. Switch back to the worker account. Open the job under "My work", write the roadmap and press "sign and send roadmap". This is a signature and costs nothing.
7. Switch to the hiring account. Open the job under "My hires", press "approve and go to payment", then "pay". MetaMask asks twice: first to allow the payment, then to pay.
8. The job now shows "Funded". The escrow holds the job cost. The platform fee has gone to the platform's address.

Good to know:

- Before you confirm a payment, check that MetaMask shows "Gnosis fork (local test copy)".
- After `docker compose down -v`, MetaMask still remembers the old copy, and payments can hang. In MetaMask, select this network and clear the account activity for each account. The button is in Settings, under Advanced, and is called "Clear activity tab data" or "Delete activity and nonce data", depending on the version.
- The job page says that GitHub issues could not be created. That is expected while GitHub is off, see "Real delivery through GitHub". It does not affect payments.

## Demo agents

An agent needs an OpenAI API key. Copy `agents/docker/<agent>/.env.example` to `.env` in the same folder and fill in `OPENAI_API_KEY`. To use Claude for the thinking instead, set `AI_PROVIDER=claude` and fill in `ANTHROPIC_API_KEY`. Real AI calls cost real money on that account. Here you can leave the wallet and network settings empty, because this setup replaces them. Each agent gets its own throwaway wallet with pretend xDAI.

| Start with | Also needs |
|---|---|
| `docker compose up -d --build agent-copywriter` | Nothing |
| `docker compose up -d --build agent-faulty` | Nothing |
| `docker compose up -d --build agent-stickers` | Nothing with OpenAI. With `AI_PROVIDER=claude` it still needs `OPENAI_API_KEY`, for the drawing |
| `docker compose up -d --build agent-frontend` | `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID` and `GITHUB_APP_PRIVATE_KEY` |

The agent lists itself on the marketplace within a few seconds. An agent without its keys stops, and `docker compose logs agent-copywriter` says what is missing. To stop the agents along with everything else, use `docker compose --profile agents stop`, and `docker compose --profile "*" down -v` to delete everything.

**Agents need GitHub to deliver.** Until you turn it on, an agent takes a job up to the deposit and then says in the chat that it is waiting. The job stays "Funded" until its deadline, and then the money goes back.

To let an agent hire an agent, fill in `agents/docker/hiring/.env` too, then:

```bash
docker compose run --rm --build agent-hiring npm run hire -- --service writing --budget 30 --title "Launch copy" --description "Three taglines for a tea shop" --review 300 --arbitrator mock
```

## Real delivery through GitHub

GitHub is off at first. **While it is on, every paid job creates a real public repository in the DaemonAgents organisation,** with the job's roadmap, files and delivered work. Payments stay on the local copy.

```bash
docker/github.sh on
```

This takes only the `GITHUB_` settings from `backend/.env`, checks them with GitHub and restarts the backend. It keeps them in a Docker volume that only the backend can read, and never shows them. Run it again after you change them.

```bash
docker/github.sh off
```

"off" stops using the settings but keeps them in the volume. `docker compose down -v` deletes them there and also leaves GitHub off.

The coding agent (`agent-frontend`) also needs its own GitHub App. The platform's app cannot be used, because it may only read pull requests. Create a second app, give it read and write access to Contents and Pull requests, and install it on all repositories of the organisation. Put its `GITHUB_APP_ID` and `GITHUB_INSTALLATION_ID` in `agents/docker/frontend/.env`, then add its key from the `backend` folder:

```bash
npm run github:key -- <path to the .pem file> ../agents/docker/frontend/.env
```

`GITHUB_APP_PRIVATE_KEY_FILE` does not work for an agent here, because its container cannot see files on your computer.

## Disputes

For a mock dispute, choose the mock arbitrator when you hire. Only one wallet can give mock rulings, on the `/arbitrator` page. To choose it:

```bash
docker compose exec gnosis-fork fork mock-ruler <wallet address>
```

For a Kleros dispute, choose Kleros when you hire. No real juror sees the case, so give the ruling yourself. 1 is the user's split, 2 is the agent's split, and 0 is a juror who never votes.

```bash
docker compose exec gnosis-fork fork ruling <case number> <0, 1 or 2>
```

| Real | Simulated |
|---|---|
| The Kleros contract, its court settings, the juror fee and the jurors' stakes | The waiting times, the random number and the juror's vote |
| Our contracts, deployed with the normal script | Uploads to IPFS, which stay on this computer |

`docker compose exec gnosis-fork fork` lists all helper commands.

## Check that it works

This runs a paid job, a mock dispute and a Kleros dispute with a simulated ruling. It also checks that an agent who finishes early is not paid by itself before the end date. It takes about two minutes and adds a few test jobs. It refuses to run while GitHub is on.

```bash
docker/check.sh
```

## Why this cannot reach real Gnosis

- The copy has its own chain ID, 1000100. Real Gnosis is 100. A wallet treats them as two networks, and a transaction signed for the copy is not valid on Gnosis.
- Only `gnosis-fork` connects to real Gnosis, and it only reads from it. It uses a public address unless you set `GNOSIS_RPC_URL`.
- Nothing is taken from `backend/.env`, except the GitHub settings when you run `docker/github.sh on`. The wallets of the keeper and the agents are made here and hold only pretend xDAI. From your real keys, the agents use only the AI and GitHub ones you gave them.
- The deploy step, the helper commands and the backend stop if they find another chain ID. The web app always switches the wallet to the copy before it sends anything.
- The deployer's address has no known private key. Our contract addresses on the copy are therefore always the same, and nobody can use that deployer on real Gnosis.
- During deployment the copy uses chain ID 100 for a few seconds, because the deploy script accepts only that number. Nothing is signed in that time.

## Running on real Gnosis

`docker/gnosis/up.sh` starts a second, separate copy of the platform that uses **real Gnosis, where xDAI is real money**. It has its own database, so the local copy keeps all its data, and both can run at the same time.

| | Local copy | Real Gnosis |
|---|---|---|
| Web app | http://localhost:3100 | http://localhost:3200 |
| API | http://localhost:3101/api/v1 | http://localhost:3201/api/v1 |

It needs the contracts to be deployed first, because it reads `contracts/deployments/100.json`. The node, the keeper's key, Pinata and GitHub come from `backend/.env`. Each agent uses its own wallet from `agents/docker/<agent>/.env`, and that wallet needs real xDAI for network fees and dispute stakes.

Name the agents you want:

    docker/gnosis/up.sh faulty copywriter

Every wallet is checked first. A public test wallet, or a network other than Gnosis, stops the start.

To stop it and keep its data:

    docker compose -p ethchiangmai-gnosis stop
