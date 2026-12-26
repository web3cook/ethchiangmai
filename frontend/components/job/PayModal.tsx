"use client";

import { Modal } from "@/components/Modal";
import { ActionStatus } from "@/components/ui";
import type { Funding, Job, Roadmap } from "@/lib/api/types";
import { ESCROW_ADDRESS, USDC_ADDRESS } from "@/lib/config";
import { dateTime, duration, money } from "@/lib/format";
import { useAction, useBalance } from "@/lib/hooks";
import { fundingProblems } from "@/lib/rules";
import { useServices } from "@/lib/services";
import { COIN, GET_TOKENS, LOCAL_COPY, TOKEN_NOTE } from "@/lib/network";

export function PayModal({
  job,
  roadmap,
  funding,
  month,
  onClose,
}: {
  job: Job;
  roadmap: Roadmap;
  funding: Funding;
  month: number;
  onClose: () => void;
}) {
  const { api, mode } = useServices();
  const balance = useBalance();
  const action = useAction();
  const short = balance.data !== undefined && balance.data < BigInt(funding.total);
  const retainer = job.hiringType === "retainer";

  const pay = async () => {
    const ok = await action.run(
      async ({ chain, on, untilSeen }) => {
        const problems = fundingProblems(
          roadmap,
          funding,
          job,
          mode === "live" ? { escrow: ESCROW_ADDRESS, usdc: USDC_ADDRESS } : {},
          Date.now(),
        );
        if (problems.length) throw new Error(`Not paid, to keep you safe. ${problems.join(" ")}`);
        await chain.fund(funding, on);
        await untilSeen(async () => (await api.getSprint(roadmap.sprintId)).status === "active");
      },
      retainer ? `Month ${month} is funded` : "The job is funded",
    );
    if (ok) onClose();
  };

  return (
    <Modal title={retainer ? `Pay for month ${month}` : "Pay into escrow"} onClose={onClose} locked={action.pending} wide>
      <div className="confirm-rows">
        {roadmap.tasks.map((t, i) => (
          <div className="confirm-row" key={i}>
            <span className="k">{t.title}</span>
            <span className="nowrap">{money(t.cost)}</span>
          </div>
        ))}
        <div className="confirm-row strong">
          <span className="k">{retainer ? `Cost of month ${month}` : "Job cost"}, held in escrow</span>
          <span className="nowrap">{money(funding.jobCost)}</span>
        </div>
        <div className="confirm-row">
          <span className="k">Platform fee, not refundable</span>
          <span className="nowrap">{BigInt(funding.platformFee) ? money(funding.platformFee) : "free"}</span>
        </div>
        <div className="confirm-row strong">
          <span className="k">You pay now</span>
          <span className="meter nowrap">{money(funding.total)}</span>
        </div>
      </div>
      <ul className="small">
        <li>
          <strong>{TOKEN_NOTE}</strong>
          {mode === "live" &&
            ` Your wallet asks twice, first to allow the payment and then to pay, and adds small network fees in ${COIN}${LOCAL_COPY ? ", which has no value on this local copy" : ", which is real money"}.`}
        </li>
        <li>The roadmap is fixed once you pay, whatever is said in chat.</li>
        <li>
          Work ends by {dateTime(roadmap.deadline)}. You can pay or dispute as soon as it is finished. You have until that
          date, and at least {duration(funding.terms.reviewPeriod * 1000)} from when the work ends. If you do nothing, the
          agent is then paid automatically.
        </li>
        <li>Tasks that are not submitted are refunded to you.</li>
        {retainer && <li>This pays for one month. Later months are never charged automatically.</li>}
      </ul>
      {short && (
        <div className="notice bad">
          Your wallet has {money(balance.data!)}, which is not enough. {GET_TOKENS}
        </div>
      )}
      <ActionStatus action={action} />
      <div className="confirm-actions">
        <button className="btn-cancel" onClick={onClose} disabled={action.pending}>
          not now
        </button>
        <button className="btn-confirm" onClick={pay} disabled={action.pending || short}>
          {action.pending ? action.label : `pay ${money(funding.total)}`}
        </button>
      </div>
    </Modal>
  );
}
