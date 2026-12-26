# contracts

The escrow that holds job payments and decides who is paid. Built with Foundry for Gnosis mainnet. Jobs are paid in test USDC with no value. **Dispute stakes are real xDAI, and this is an unaudited prototype.**

| Contract | Purpose |
|---|---|
| `SprintEscrow` | Holds payments and stakes, and applies every money rule. The agreed interface is `src/interfaces/ISprintEscrow.sol` |
| `TestUSDC` | Test money with no value. Anyone can create it with `mint` |
| `MockArbitrator` | **Mock** for the demo. Its owner picks the ruling. It has the same interface as Kleros |

## Set up and test

You need [Foundry](https://getfoundry.sh) and Node.js.

```bash
npm ci
```

```bash
forge test
```

`KlerosFork.t.sol` is skipped by default. It runs whole disputes through the real Kleros contract on a private copy of Gnosis, and sends nothing to the network. Time, the random number and the juror's vote are simulated.

```bash
GNOSIS_RPC_URL=https://rpc.gnosischain.com forge test --match-contract KlerosFork -vv
```

## What other folders use

- `abi/*.json`: one plain ABI array for each contract. Run `./export-abi.sh` after any contract change.
- `deployments/100.json`: written by the deploy script. Keys: `chainId`, `startBlock`, `SprintEscrow`, `TestUSDC`, `MockArbitrator`, `KlerosLiquid`, `courtId`, `jurors`, `metaEvidenceUri`. Read events from `startBlock`.

**Deployed on Gnosis mainnet.** `deployments/100.json` holds the current addresses. Deploying again replaces them in that file.

## Rules that are easy to miss

- Job costs, platform fees and splits are in test USDC units (6 decimals). Stakes and the juror fee are in wei of xDAI (18 decimals).
- The user approves the job cost plus the platform fee on `TestUSDC` before `fundSprint`.
- A split is how much of the submitted amount goes to the agent. The user gets the rest.
- The last second of a deadline, review period or reply period still counts as in time.
- A sprint whose deadline has passed stays `Active` until someone calls `endSprint`. Until then `approvePayment`, `raiseDispute` and `release` fail with `WrongStatus`. Anyone can call `endSprint`.
- The review ends at the later of the deadline and the sprint's end plus `reviewPeriod`. Finishing or quitting early never brings the automatic payment forward, but the user can approve at any time.
- The user can still call `approvePayment` after the review period, if nobody has called `release` yet.
- The agent has as long to reply to a dispute as the `reviewPeriod` in the terms, but at most 24 hours. After that, nothing happens until someone calls `openCaseWithoutReply`. Anyone can.
- `requiredStake` gives the amount to send at each step of a dispute.
- If the agent never replies, the user's stake pays the juror, even if the user wins.
- Without a decision, the payment is split 50/50. With one juror, that also happens if the juror does not vote.
- Kleros tools expect evidence links that start with `/ipfs/`. The contract accepts any plain URL.
- If Kleros never rules, the money stays locked, because nobody else can decide it.

## Run it on a local chain

```bash
anvil
```

```bash
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 --unlocked --broadcast
```

This writes `deployments/31337.json`, which git ignores. `KlerosLiquid` is a stand-in there.

## Deploy to Gnosis

**This spends real xDAI. Ask Rohit first.**

1. Upload `template/policy.md` to IPFS.
2. In a copy of `template/meta-evidence.json`, replace `__POLICY_URI__` with `/ipfs/<hash of the policy>`. Upload that copy too.
3. Copy `.env.example` to `.env` and set `META_EVIDENCE_URI` to `/ipfs/<hash of that copy>`. Decide who holds `MOCK_RULER`, because that wallet gives the demo rulings.
4. Make a new deployer wallet, saved in an encrypted keystore. It asks for a password and shows only the address, which is where to send the xDAI.

```bash
./new-wallet.sh deployer
```

   If you already have a wallet for this, import its key instead. Never put the key in a file or a chat.

```bash
cast wallet import deployer --interactive
```

5. Dry run. This writes no addresses file and sends nothing.

```bash
forge script script/Deploy.s.sol --rpc-url gnosis --account deployer --sender <deployer address>
```

6. Deploy by adding `--broadcast`. Always pass `--sender`: without it the script stops, because the owner would be an address nobody controls. Then check that the escrow has code before using the addresses file.

```bash
forge script script/Deploy.s.sol --rpc-url gnosis --account deployer --sender <deployer address> --broadcast
```

The question, policy, court and number of jurors are fixed at deployment. Changing one means deploying the escrow again.
