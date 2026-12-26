import type { Address, Chain as Network, PublicClient, WalletClient } from "viem";
import type { Hex, SprintTerms } from "@/lib/api/types";
import { coin, money, sameAddress } from "@/lib/format";
import { escrowAbi, mockArbitratorAbi, termsTypes, usdcAbi } from "./abi";
import type { Chain, OnStep, TxStep } from "./chain";
import { waitUntilMined } from "./receipt";
import { isDeclined } from "./errors";
import { getGasFees } from "./gas";
import { GET_TOKENS, COIN, TOKEN_GIFT, topUp } from "@/lib/network";

const toContractTerms = (t: SprintTerms) => ({
  user: t.user as Address,
  agent: t.agent as Address,
  hiringType: t.hiringType,
  arbitrator: t.arbitrator,
  deadline: BigInt(t.deadline),
  fundBy: BigInt(t.fundBy),
  reviewPeriod: t.reviewPeriod,
  roadmapHash: t.roadmapHash as Hex,
  nonce: BigInt(t.nonce),
  taskCosts: t.taskCosts.map(BigInt),
});

function need(address: Address | undefined, setting: string): Address {
  if (!address) throw new Error(`The app is not set up yet: ${setting} is missing. Add it to the frontend's .env file.`);
  return address;
}

export interface Deployment {
  chain: Network;
  usdc?: Address;
  escrow?: Address;
  mockArbitrator?: Address;
}

/** Sends real transactions from the connected wallet. */
export function liveChain(
  client: PublicClient,
  getWallet: () => Promise<WalletClient>,
  account: Address,
  deployed: Deployment,
): Chain {
  const { chain } = deployed;
  const usdc = () => need(deployed.usdc, "NEXT_PUBLIC_USDC_ADDRESS");
  const escrow = () => need(deployed.escrow, "NEXT_PUBLIC_ESCROW_ADDRESS");

  async function ready(on?: OnStep): Promise<WalletClient> {
    const wallet = await getWallet();
    if ((await wallet.getChainId()) === chain.id) return wallet;
    on?.("switching");
    await wallet.switchChain({ id: chain.id });
    return getWallet();
  }

  /** Runs a call as a dry run first, so a mistake is explained before the wallet opens. */
  async function send(
    on: OnStep,
    simulate: () => Promise<{ request: unknown }>,
    [prepare, ask, sent]: [TxStep, TxStep, TxStep] = ["preparing", "signing", "confirming"],
  ): Promise<void> {
    on(prepare);
    const fees = await getGasFees(client);
    const held = await coinBalance();
    // 21,000 is the least gas any transaction uses, so less than that can never be enough.
    if (held === 0n || held < 21_000n * fees.maxFeePerGas)
      throw new Error(`Your wallet has ${held ? "too little" : "no"} ${COIN} for the network fee. Nothing was charged. ${topUp(account)}`);
    const wallet = await ready(on);
    on(prepare);
    const { request } = await simulate();
    const call = { ...(request as Parameters<WalletClient["writeContract"]>[0]), ...fees, account, chain };
    on(ask);
    const hash = await wallet.writeContract(call as Parameters<WalletClient["writeContract"]>[0]);
    on(sent);
    await waitUntilMined(client, hash);
  }

  const escrowCall = (
    on: OnStep,
    functionName: "quit" | "endSprint" | "approvePayment" | "release" | "acceptSplit" | "openCaseWithoutReply",
    sprintId: string,
  ) =>
    send(on, () => client.simulateContract({ address: escrow(), abi: escrowAbi, functionName, args: [BigInt(sprintId)], account }));

  const balance = () =>
    client.readContract({ address: usdc(), abi: usdcAbi, functionName: "balanceOf", args: [account] });
  const allowance = () =>
    client.readContract({ address: usdc(), abi: usdcAbi, functionName: "allowance", args: [account, escrow()] });
  const coinBalance = () => client.getBalance({ address: account });

  /**
   * Lets the escrow take exactly this payment, and says whether that needed a transaction.
   * Public nodes can lag, so it waits until the permission can be seen.
   */
  async function allow(total: bigint, on: OnStep): Promise<boolean> {
    if ((await allowance()) >= total) return false;
    await send(
      on,
      () => client.simulateContract({ address: usdc(), abi: usdcAbi, functionName: "approve", args: [escrow(), total], account }),
      ["preparing", "allowing", "allowSent"],
    );
    for (let i = 0; i < 10; i++) {
      if ((await allowance()) >= total) return true;
      await new Promise((r) => setTimeout(r, 1_000));
    }
    throw new Error(`Your wallet allowed less than ${money(total)}. Try again and allow the full amount. Nothing was charged.`);
  }

  const requiredStake = (sprintId: string) =>
    client.readContract({ address: escrow(), abi: escrowAbi, functionName: "requiredStake", args: [BigInt(sprintId)] });

  async function stakeOn(
    on: OnStep,
    functionName: "raiseDispute" | "replyToDispute",
    sprintId: string,
    toAgent: bigint,
    evidenceUri: string,
    stake: bigint,
  ): Promise<void> {
    on("preparing");
    const held = await coinBalance();
    if (held <= stake)
      throw new Error(
        `Your wallet has ${coin(held)} and this needs ${coin(stake)} and a small network fee. Nothing was charged. ${topUp(account)}`,
      );
    await send(on, () =>
      client.simulateContract({
        address: escrow(),
        abi: escrowAbi,
        functionName,
        args: [BigInt(sprintId), toAgent, evidenceUri],
        value: stake,
        account,
      }),
    );
  }

  return {
    balance,
    coinBalance,
    getTestUsdc: (on) =>
      send(on, () =>
        client.simulateContract({ address: usdc(), abi: usdcAbi, functionName: "mint", args: [account, TOKEN_GIFT], account }),
      ),
    async withdrawable() {
      const read = (functionName: "withdrawable" | "withdrawableXdai") =>
        client.readContract({ address: escrow(), abi: escrowAbi, functionName, args: [account] });
      const [token, native] = await Promise.all([read("withdrawable"), read("withdrawableXdai")]);
      return { token, coin: native };
    },
    withdraw: (on) =>
      send(on, () => client.simulateContract({ address: escrow(), abi: escrowAbi, functionName: "withdraw", args: [account], account })),

    async signTerms(terms) {
      const wallet = await ready();
      return wallet.signTypedData({
        account,
        domain: { name: "SprintEscrow", version: "1", chainId: chain.id, verifyingContract: escrow() },
        types: termsTypes,
        primaryType: "SprintTerms",
        message: toContractTerms(terms),
      });
    },
    cancelTerms: (nonce, on) =>
      send(on, () =>
        client.simulateContract({
          address: escrow(),
          abi: escrowAbi,
          functionName: "cancelTerms",
          args: [BigInt(nonce)],
          account,
        }),
      ),

    async fund(funding, on) {
      on("preparing");
      const total = BigInt(funding.total);
      const held = await balance();
      if (held < total)
        throw new Error(`Your wallet has ${money(held)} and this needs ${money(total)}. ${GET_TOKENS} Nothing was charged.`);
      const second = await allow(total, on);
      await send(
        on,
        () =>
          client.simulateContract({
            address: escrow(),
            abi: escrowAbi,
            functionName: "fundSprint",
            args: [toContractTerms(funding.terms), funding.agentSignature as Hex],
            account,
          }),
        second ? ["between", "paying", "paySent"] : undefined,
      ).catch((e: unknown) => {
        if (second && isDeclined(e))
          throw new Error("You allowed the payment but declined to pay. Nothing was charged. If you try again, your wallet asks only once.");
        throw e;
      });
    },

    submitTask: (sprintId, taskIndex, evidenceHash, on) =>
      send(on, () =>
        client.simulateContract({
          address: escrow(),
          abi: escrowAbi,
          functionName: "submitTask",
          args: [BigInt(sprintId), BigInt(taskIndex), evidenceHash],
          account,
        }),
      ),
    quit: (id, on) => escrowCall(on, "quit", id),
    endSprint: (id, on) => escrowCall(on, "endSprint", id),
    approvePayment: (id, on) => escrowCall(on, "approvePayment", id),
    release: (id, on) => escrowCall(on, "release", id),

    requiredStake,
    raiseDispute: (id, toAgent, uri, stake, on) => stakeOn(on, "raiseDispute", id, toAgent, uri, stake),
    acceptSplit: (id, on) => escrowCall(on, "acceptSplit", id),
    answerDispute: (id, toAgent, uri, stake, on) => stakeOn(on, "replyToDispute", id, toAgent, uri, stake),
    // Sends nothing. If the juror fee went up since the dispute was raised, the contract refuses this, because the caller
    // would have to pay the difference and not get it back.
    openCase: (id, on) => escrowCall(on, "openCaseWithoutReply", id),
    submitEvidence: (id, uri, on) =>
      send(on, () =>
        client.simulateContract({
          address: escrow(),
          abi: escrowAbi,
          functionName: "submitEvidence",
          args: [BigInt(id), uri],
          account,
        }),
      ),
    isMockArbitrator: async () => {
      if (!deployed.mockArbitrator) return false;
      const owner = await client.readContract({
        address: deployed.mockArbitrator,
        abi: mockArbitratorAbi,
        functionName: "owner",
      });
      return sameAddress(owner, account);
    },
    giveMockRuling: (disputeId, ruling, on) =>
      send(on, () =>
        client.simulateContract({
          address: need(deployed.mockArbitrator, "NEXT_PUBLIC_MOCK_ARBITRATOR_ADDRESS"),
          abi: mockArbitratorAbi,
          functionName: "giveRuling",
          args: [BigInt(disputeId), BigInt(ruling)],
          account,
        }),
      ),
  };
}
