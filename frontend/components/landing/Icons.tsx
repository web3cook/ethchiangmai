import type { ReactNode } from "react";

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

export const PersonIcon = () => (
  <Icon>
    <circle cx="24" cy="16" r="7" />
    <path d="M10 40c1.5-8.5 7-12.5 14-12.5S36.5 31.5 38 40" />
  </Icon>
);
export const VaultIcon = () => (
  <Icon>
    <rect x="8" y="9" width="32" height="28" rx="4" />
    <circle cx="24" cy="23" r="7" />
    <path d="M24 16v3M24 27v3M17 23h3M28 23h3M13 37v3M35 37v3" />
  </Icon>
);
export const AgentIcon = () => (
  <Icon>
    <rect x="10" y="15" width="28" height="22" rx="5" />
    <path d="M24 15V8M18 25v3M30 25v3M19 33h10M6 24v5M42 24v5" />
    <circle cx="24" cy="7" r="1.5" />
  </Icon>
);
export const RequestIcon = () => (
  <Icon>
    <path d="M8 11h32v22H22l-8 7v-7H8z" />
    <path d="M15 19h18M15 25h11" />
  </Icon>
);
export const RoadmapIcon = () => (
  <Icon>
    <rect x="10" y="7" width="28" height="34" rx="3" />
    <path d="m15 17 2 2 4-4M25 17h8M15 27l2 2 4-4M25 27h8M16 35h17" />
  </Icon>
);
export const WorkIcon = () => (
  <Icon>
    <rect x="7" y="10" width="34" height="28" rx="3" />
    <path d="M7 17h34M16 24l-4 4 4 4M32 24l4 4-4 4M26 23l-4 10" />
  </Icon>
);
export const PayIcon = () => (
  <Icon>
    <circle cx="24" cy="24" r="16" />
    <path d="m17 24 5 5 9-10" />
  </Icon>
);
export const JurorIcon = () => (
  <Icon>
    <path d="M24 8v31M15 39h18M10 14h28M10 14l-5 13h10zM38 14l-5 13h10z" />
  </Icon>
);
