import { JobList } from "@/components/JobList";
import { PageHead, SignedIn } from "@/components/ui";
import { Withdrawable } from "@/components/Withdrawable";

export default function WorkPage() {
  return (
    <div>
      <PageHead kicker="MY WORK" title="Work you do for others">
        Answer requests with a roadmap, submit tasks with proof, and get paid from escrow.
      </PageHead>
      <SignedIn why="Requests are sent to your wallet.">
        <Withdrawable />
        <JobList role="agent" />
      </SignedIn>
    </div>
  );
}
