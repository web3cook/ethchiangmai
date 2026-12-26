import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // The rules for agents are in the AGENTS.md at the root of the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // This folder is the whole app, whatever lockfiles exist above it.
  turbopack: { root: path.resolve(__dirname) },
};

export default nextConfig;
