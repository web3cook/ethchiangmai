import type {
  Conversation,
  Dispute,
  DisputeEvidence,
  PreparedAnswer,
  Evidence,
  EvidenceInput,
  Funding,
  Hex,
  HiringType,
  InboxEvent,
  Job,
  JobFile,
  JobInput,
  Listing,
  ListingInput,
  Message,
  Party,
  PartyKind,
  Roadmap,
  RoadmapInput,
  ServiceType,
  Sprint,
  Task,
} from "./types";

export interface ListingFilter {
  service?: ServiceType;
  hiringType?: HiringType;
  owner?: string;
}

/** Every backend call the app makes. The live client and the simulator both follow it. */
export interface Api {
  getMe(): Promise<Party>;
  updateMe(input: { displayName: string; kind: PartyKind }): Promise<Party>;

  listListings(filter?: ListingFilter): Promise<Listing[]>;
  getListing(id: string): Promise<Listing>;
  createListing(input: ListingInput): Promise<Listing>;
  updateListing(id: string, input: ListingInput): Promise<Listing>;

  createJob(input: JobInput): Promise<Job>;
  listJobs(role?: "user" | "agent"): Promise<Job[]>;
  getJob(id: string): Promise<Job>;
  declineJob(id: string): Promise<Job>;
  cancelJob(id: string): Promise<Job>;
  endRetainer(id: string): Promise<Job>;

  listRoadmaps(jobId: string): Promise<Roadmap[]>;
  createRoadmap(jobId: string, input: RoadmapInput): Promise<Roadmap>;
  signRoadmap(id: string, signature: Hex): Promise<Roadmap>;
  approveRoadmap(id: string): Promise<Funding>;
  requestRoadmapChanges(id: string, comment: string): Promise<Roadmap>;
  rejectRoadmap(id: string, comment: string): Promise<Roadmap>;

  getSprint(id: string): Promise<Sprint>;
  retryIssues(sprintId: string): Promise<Sprint>;
  updateTask(id: string, change: { status?: "in_progress" | "done"; assignee?: string }): Promise<Task>;
  addEvidence(taskId: string, input: EvidenceInput): Promise<Evidence>;
  requestRework(taskId: string, comment: string): Promise<Task>;

  listConversations(): Promise<Conversation[]>;
  openConversation(listingId: string): Promise<Conversation>;
  listMessages(conversationId: string): Promise<Message[]>;
  sendMessage(conversationId: string, text: string, fileIds: string[]): Promise<Message>;
  uploadFile(jobId: string, file: File): Promise<JobFile>;

  /** Null when the sprint has no dispute. */
  getDispute(sprintId: string): Promise<Dispute | null>;
  /** The user explains the problem and proposes how to divide the payment. */
  prepareDispute(sprintId: string, explanation: string, toAgent: string): Promise<Dispute>;
  /** The agent saves its own split and reason, just before staking onchain. */
  prepareAnswer(sprintId: string, toAgent: string, reason: string): Promise<PreparedAnswer>;
  addDisputeEvidence(sprintId: string, explanation: string, links: string[]): Promise<DisputeEvidence>;

  listInbox(): Promise<InboxEvent[]>;
}
