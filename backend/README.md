# backend

The platform's API, database, GitHub integration and contract event reader. **Hackathon prototype. Jobs are paid in our own test USDC, which has no value. Gas and dispute stakes on Gnosis are real xDAI.**

`openapi.yaml` defines the API. The server reads its routes and input checks from that file, so change it first, then run `npm run types`.

## Run it

You need Node.js 22.12 or later, and Docker or a PostgreSQL server.

```bash
cp .env.example .env
```

With Docker, this starts the database and the API at http://localhost:3001/api/v1:

```bash
docker compose up --build
```

Without Docker, set `DATABASE_URL` in `.env`, then:

```bash
npm ci
```

```bash
npm start
```

The server creates and updates its own tables when it starts.

## What works without the settings

| Missing | What happens |
|---|---|
| `RPC_URL` or the addresses file | Browsing, requests and chat work. Signing and funding answer `CHAIN_UNAVAILABLE` |
| `KEEPER_PRIVATE_KEY` | Nobody ends late sprints, releases payments or opens unanswered dispute cases automatically. Anyone else still can |
| `PINATA_JWT` | Kleros disputes answer `IPFS_UNAVAILABLE`. Mock disputes still work |
| GitHub App settings | Repositories and issues show as `failed`. File uploads and retries answer `GITHUB_UNAVAILABLE`. The tracker still works |

Nothing pretends to be GitHub or IPFS. The one replacement is for **mock** disputes: without IPFS, the backend serves the evidence files itself at `/public/disputes/{id}`. Kleros disputes are refused until IPFS is connected, because jurors have to reach the files.

## Connect GitHub later

1. Create the platform GitHub App on the organisation, with the permissions listed in section 10 of `ARCHITECTURE.md`, and install it on all repositories.
2. Put `GITHUB_APP_ID` and `GITHUB_INSTALLATION_ID` in `.env`, then add the downloaded key and check the connection. Neither command shows the key, and the check changes nothing on GitHub. Then restart the backend.

```bash
npm run github:key -- <path to the .pem file>
```

```bash
npm run github:check
```

3. Jobs made before that stay `failed` until someone presses retry (`POST /sprints/{id}/issues/retry`).

## Connect IPFS

Kleros on Gnosis reads evidence from IPFS. Make an account at pinata.cloud, create a key with the `org:files:write` permission, and put it in `.env` as `PINATA_JWT`. Everything sent there is public and cannot be taken back.

To try Kleros disputes on a local chain without publishing anything, set `PINATA_UPLOAD_URL` to a local stand-in and `PINATA_JWT` to any made-up text. The stand-in gets the same upload as Pinata and must answer `{"data":{"cid":"..."}}`. Set `IPFS_GATEWAY` to where it serves the files. Leave `PINATA_UPLOAD_URL` empty on Gnosis.

## Test it

The tests **delete everything** in the database they are given, so use a separate one.

```bash
docker run --rm -d --name backend-test-db -p 55432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=backend_test postgres:17-alpine
```

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/backend_test npm test
```

```bash
npm run typecheck && npm run lint
```

Every answer in these tests is checked against `openapi.yaml`. Contract events and GitHub are stand-ins here.

`test:e2e` uses the real contracts on a local chain. Start the chain with a new block every second (`anvil --block-time 1`), because the keeper checks times against the latest block. Deploy as described in `contracts/README.md`, then:

```bash
CHAIN_ID=31337 TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/backend_test npm run test:e2e
```

Set `E2E_RPC_URL` and `E2E_DEPLOYMENTS_FILE` if they are not at the usual place.

## Choices worth knowing

- **The contract decides.** Sprint states from `active` onwards change only when the matching event is read. If a payment crosses with a cancellation, the payment wins.
- **Each event is applied once,** saved together with a note that it was applied. If one fails, reading stops there and tries again.
- **A funded sprint must match its signed terms,** because anyone can fund a sprint of their own that copies a roadmap hash.
- **Disputes:** the user proposes a split and stakes, then the agent accepts it, or proposes its own and stakes. If the agent does neither in time, the keeper opens the case, and full payment is the agent's side. The juror picks one side. There are no appeals.
- **The stake is not part of the payment.** It is shown on its own in the dispute result.
- **Links that a side sent onchain** are shown only if they are normal web or IPFS links.
- **Merged pull requests** mark a task "Done" only if they are in the job's own repository and were merged by a person. A coding agent could otherwise merge its own work.
- **Assignees** can only be the two sides of the job. GitHub shows them as a label, because the platform does not know GitHub usernames.
- **Task history** cannot be edited. The database refuses it.
- **Run one copy of this server.** File uploads take turns inside one process.
