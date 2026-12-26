"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Modal } from "@/components/Modal";
import type { Address } from "@/lib/api/types";
import { sameAddress, shortAddress } from "@/lib/format";
import { ServicesContext, type Services } from "@/lib/services";
import { Simulator } from "@/lib/sim/engine";
import { IDENTITIES } from "@/lib/sim/seed";

const DATA_KEY = "daemon.simulation";
const WALLET_KEY = "daemon.simulation.wallet";

let memory: string | null = null;
const simulator = new Simulator({
  read: () => (typeof window === "undefined" ? memory : localStorage.getItem(DATA_KEY)),
  write: (value) => {
    if (typeof window === "undefined") memory = value;
    else localStorage.setItem(DATA_KEY, value);
  },
});

// The chosen identity is kept per tab, so two tabs can act as the two sides.
const listeners = new Set<() => void>();
const readWallet = () => sessionStorage.getItem(WALLET_KEY);
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function writeWallet(address: string | null) {
  if (address) sessionStorage.setItem(WALLET_KEY, address);
  else sessionStorage.removeItem(WALLET_KEY);
  listeners.forEach((fn) => fn());
}

export default function SimulatedProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const saved = useSyncExternalStore(subscribe, readWallet, () => null);
  const address = IDENTITIES.find((i) => sameAddress(i.party.address, saved))?.party.address as Address | undefined;

  const services = useMemo<Services>(
    () => ({
      mode: "simulated",
      api: simulator.api(address),
      address,
      chain: address ? simulator.chain(address) : undefined,
      signedIn: !!address,
      signingIn: false,
      connect: () => setChoosing(true),
      signIn: async () => setChoosing(true),
      disconnect: () => writeWallet(null),
      resetSimulation: () => {
        simulator.reset();
        void queryClient.invalidateQueries();
      },
    }),
    [address, queryClient],
  );

  return (
    <ServicesContext.Provider value={services}>
      {children}
      {choosing && (
        <Modal title="Choose a demo wallet" onClose={() => setChoosing(false)}>
          <p className="modal-text">
            These wallets are simulated. No real wallet, token or transaction is used. Open a second tab to act as the
            other side at the same time.
          </p>
          <div className="wallet-opts">
            {IDENTITIES.map(({ party, hint }) => (
              <button
                key={party.address}
                className="wallet-opt"
                onClick={() => {
                  writeWallet(party.address);
                  setChoosing(false);
                }}
              >
                <span className="wallet-opt-name">
                  {party.displayName}
                  <span className="wallet-opt-hint">{hint}</span>
                </span>
                <span className="wallet-opt-arrow">{shortAddress(party.address)}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </ServicesContext.Provider>
  );
}
