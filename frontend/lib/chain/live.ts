import type { Address, Chain as Network, PublicClient, WalletClient } from "viem";
import type { Hex, SprintTerms } from "@/lib/api/types";
import { money, sameAddress } from "@/lib/format";
import { escrowAbi, mockArbitratorAbi, termsTypes } from "./abi";
import type { Chain, OnStep } from "./chain";
import { getGasFees } from "./gas";
import { TOP_UP } from "@/lib/network";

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
  ): Promise<void> {
    const wallet = await ready(on);
    on("signing");
    const { request } = await simulate();
    const fees = await getGasFees(client);
    const call = { ...(request as Parameters<WalletClient["writeContract"]>[0]), ...fees, account, chain };
    const hash = await wallet.writeContract(call as Parameters<WalletClient["writeContract"]>[0]);
    on("confirming");
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("The transaction failed onchain. Nothing changed. Try again.");
  }

  const escrowCall = (
    on: OnStep,
    functionName: "quit" | "endSprint" | "approvePayment" | "release" | "acceptSplit" | "openCaseWithoutReply",
    sprintId: string,
  ) =>
    send(on, () => client.simulateContract({ address: escrow(), abi: escrowAbi, functionName, args: [BigInt(sprintId)], account }));

  const balance = () => client.getBalance({ address: account });

  async function mustHold(total: bigint): Promise<void> {
    const held = await balance();
    if (held <= total)
      throw new Error(
        `Your wallet has ${money(held)} and this needs ${money(total)} and a small network fee. ${TOP_UP} Nothing was charged.`,
      );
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
    await mustHold(stake);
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
    withdrawable: () =>
      client.readContract({ address: escrow(), abi: escrowAbi, functionName: "withdrawable", args: [account] }),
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
      const total = BigInt(funding.total);
      await mustHold(total);
      await send(on, () =>
        client.simulateContract({
          address: escrow(),
          abi: escrowAbi,
          functionName: "fundSprint",
          args: [toContractTerms(funding.terms), funding.agentSignature as Hex],
          value: total,
          account,
        }),
      );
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
