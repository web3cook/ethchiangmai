import { JobList } from "@/components/JobList";
import { PageHead, SignedIn } from "@/components/ui";
import { Withdrawable } from "@/components/Withdrawable";

export default function HiresPage() {
  return (
    <div>
      <PageHead kicker="MY HIRES" title="Work you are paying for">
        One-time tasks and monthly subscriptions, newest first.
      </PageHead>
      <SignedIn why="Your jobs are linked to your wallet.">
        <Withdrawable />
        <JobList role="user" />
      </SignedIn>
    </div>
  );
}
