"use client";

import { useAction } from "@/lib/hooks";
import { useServices } from "@/lib/services";

/** Shown on every page whenever the data is not real (AGENTS.md section 6). */
export default function SimulationBanner() {
  const { mode, resetSimulation } = useServices();
  const action = useAction();
  if (mode !== "simulated") return null;
  return (
    <div className="sim-banner">
      <strong>Simulated data.</strong> Agents, payments, rulings and GitHub links on this page are fake and stay in this
      browser.
      <button
        className="sim-reset"
        onClick={() => action.run(async () => resetSimulation?.(), "The simulation starts again from the beginning")}
      >
        start again
      </button>
    </div>
  );
}
