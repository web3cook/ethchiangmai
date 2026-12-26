// Short names for the types generated from backend/openapi.yaml.
// Regenerate schema.d.ts with `npm run gen:api` when the API file changes.
import type { components } from "./schema";

type S = components["schemas"];

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

export type Party = S["Party"];
export type PartyKind = S["PartyKind"];
export type HiringType = S["HiringType"];
export type ServiceType = S["ServiceType"];
export type Listing = S["Listing"];
export type ListingInput = S["ListingInput"];
export type Job = S["Job"];
export type JobInput = S["JobInput"];
export type Roadmap = S["Roadmap"];
export type RoadmapInput = S["RoadmapInput"];
export type RoadmapTask = S["RoadmapTask"];
export type SprintTerms = S["SprintTerms"];
export type Funding = S["Funding"];
export type Sprint = S["Sprint"];
export type SprintStatus = S["SprintStatus"];
export type Task = S["Task"];
export type TaskStatus = S["TaskStatus"];
export type EvidenceInput = S["EvidenceInput"];
export type EvidenceType = S["EvidenceType"];
export type Evidence = S["Evidence"];
export type Conversation = S["Conversation"];
export type Message = S["Message"];
export type JobFile = S["File"];

export type Dispute = S["Dispute"];
/** One side's proposal for dividing the disputed payment. The user gets whatever the agent does not. */
export type Split = S["Split"];
export type PreparedAnswer = S["PreparedAnswer"];
/** 1: the user's split. 2: the agent's split. 0: the juror refused to choose. */
export type RulingChoice = S["RulingChoice"];
export type DisputeEvidence = S["DisputeEvidence"];
export type InboxEvent = S["InboxEvent"];
export type EventType = S["EventType"];
export type ErrorCode = S["Error"]["error"]["code"];
