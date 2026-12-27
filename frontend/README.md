# frontend

The web app: a landing page at `/`, and the portal with the marketplace (`/marketplace`), chat, one-time tasks, monthly subscriptions, disputes and the inbox. **Unaudited hackathon prototype on Gnosis. Jobs are paid in test USDC, which has no value. Dispute stakes and network fees there are real money.**

## Run it

You need Node.js 22.12 or later.

```bash
npm ci
```

```bash
npm run dev
```

Open http://localhost:3000. With no settings, the app runs on **simulated data**: agents, payments, rulings and GitHub links are fake, stay in your browser, and a banner on every page says so. "Start again" in the banner clears them.

To play both sides, open two tabs and pick a different demo person in each.

## Use the real backend and contracts

1. Start the backend, as described in `backend/README.md`. For demo jobs, set `DEMO_MODE=true` there.
2. Copy the settings and fill them in. The addresses are in `contracts/deployments/100.json`.

```bash
cp .env.example .env.local
```

3. Set `NEXT_PUBLIC_DATA_MODE=live` and restart. Use a separate browser wallet on Gnosis that holds only a little xDAI. Jobs are paid in this project's test USDC, which has no value and comes from the button at the top of the page. Dispute stakes and network fees are paid in xDAI, which is real money.

To use a local copy of Gnosis instead, set `NEXT_PUBLIC_CHAIN_ID=1000100` and put that node's address in `NEXT_PUBLIC_RPC_URL`. Every page then says that nothing is on the real network. The app does not start with any other number, or without the node's address.

The app matches the current escrow contract and API. One-time and monthly jobs, payments and disputes with the mock juror were run in a browser with the real backend and contract on a local chain. Live mode also runs on Gnosis mainnet, where one of our test jobs became a real Kleros case, see "Running on real Gnosis" in `docker/README.md`.

If the backend has no GitHub App or no keeper wallet, the app says so where it matters. Without a keeper, somebody has to press the button that ends a sprint or releases a payment after its deadline.

## With Docker

```bash
docker build -t daemon-frontend .
```

```bash
docker run --rm -p 3000:3000 daemon-frontend
```

This runs on simulated data. For live mode, pass each setting to `docker build` with `--build-arg`, because the values are written into the browser code.

## Test it

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test
```

```bash
npm run build
```

The tests cover the money rules, the simulated flows, and that every contract function, event and error the app uses matches `../contracts/abi`.

After `backend/openapi.yaml` changes, run `npm run gen:api` and then the type check.

## Where things are

| Path | What it does |
|---|---|
| `app/` | The pages |
| `components/job/` | Roadmap, payment, tracker, evidence and dispute parts of a job |
| `lib/api/` | Types from `openapi.yaml`, and the live API client |
| `lib/chain/` | Contract calls, signing and plain-language errors |
| `lib/sim/` | The simulated backend, contract and agents |
| `lib/rules.ts` | Fees, labels and checks made before signing or paying |

`lib/services.tsx` is the one place that chooses between live and simulated. The contract decides all money. The app only explains it.
